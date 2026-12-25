import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { lockInterviewSession } from "@/server/candidates/interview-session.service";
import { interviewForRoom, interviewForSession } from "@/server/interviews/interview-room.service";
import type { Receipt } from "@/server/jobs/contracts";
import { enqueue, holdClaim } from "@/server/jobs/service";
import { listRoomRecordings, roomConnectionId, startCandidateRecording, type RoomEvent, type RoomRecording } from "@/server/providers/livekit.provider";
import { deletePrivateObject, privateObjectExists, privateObjectStoredAt, privateRecordingUrl } from "@/server/providers/storage.provider";
import { stitchJob, type StitchResult } from "./recording.contract";

type Tx = Prisma.TransactionClient;
type Room = { organisationId: string; sessionId: string; roomName: string };
const candidatePrefix = "cand-";
const connectionId = /^[A-Za-z0-9_]{1,64}$/;
// Egress closes a file a few seconds after the candidate leaves.
const stitchDelaySeconds = 30;
// Long enough to download, join and upload one interview on the runner.
const stitchLeaseSeconds = 900;
const folder = (sessionId: string) => `rec/${sessionId}/`;
const joinedKey = (sessionId: string) => `${folder(sessionId)}recording.mp4`;

// Creates or updates the row of one egress. Only keys in this session's own folder are kept,
// so a report can never point a later download or deletion at another file.
async function saveSegment(tx: Tx, room: Room, recording: RoomRecording) {
  if (!recording.objectKey.startsWith(folder(room.sessionId))) return;
  const facts = { startedAtUtc: recording.startedAt, endedAtUtc: recording.endedAt, sizeBytes: recording.sizeBytes, segmentStatus: recording.state };
  await tx.recordingSegment.upsert({ where: { egressId: recording.egressId }, update: facts,
    create: { organisationId: room.organisationId, sessionId: room.sessionId, egressId: recording.egressId, objectKey: recording.objectKey, ...facts } });
}

// A signed LiveKit report. Each candidate connection gets its own recording file, and the
// report that an egress ended stores where that file is.
export async function handleRoomEvent(event: RoomEvent) {
  if (!["participant_joined", "egress_ended"].includes(event.name)) return;
  await database().$transaction(async tx => {
    // LiveKit repeats a report that was not answered in time. The stored id makes the repeat do nothing.
    if (!(await tx.livekitEvent.createMany({ data: [{ id: event.id }], skipDuplicates: true })).count) return;
    const room = event.room ? await interviewForRoom(event.room, tx) : null;
    if (!room) return;
    if (event.name === "egress_ended") {
      if (event.recording) await saveSegment(tx, room, event.recording);
      return;
    }
    if (!event.identity?.startsWith(candidatePrefix)) return;
    const session = await lockInterviewSession(room.organisationId, room.sessionId, tx);
    // Recording needs the same consent as joining. A withdrawal closes the room anyway.
    if (!session || !hasCurrentConsent(session.consent)) return;
    // LiveKit gives every connection its own id, and the file is named after it. A rejoin is a new
    // connection and gets a new file, even while the file of the one before is still being closed.
    if (!event.connectionId || !connectionId.test(event.connectionId)) return;
    const objectKey = `${folder(room.sessionId)}seg-${event.connectionId}.mp4`;
    // If an earlier try started this connection's egress and then failed to save it, use that one.
    // A try that failed can be listed before the one that replaced it, so a working one is looked for first.
    const mine = (await listRoomRecordings(room.roomName)).filter(item => item.objectKey === objectKey);
    const started = mine.find(item => item.state !== "failed") ?? mine[0];
    if (started && started.state !== "failed") return saveSegment(tx, room, started);
    // A late or repeated report can be about a connection that has since been replaced. Egress records
    // by identity, so starting it now would record the newer connection a second time.
    // What an earlier try did start for that connection is still saved, so its file can be found.
    if (await roomConnectionId(room.roomName, event.identity) !== event.connectionId) return started && saveSegment(tx, room, started);
    await saveSegment(tx, room, await startCandidateRecording(room.roomName, event.identity, objectKey));
  }, { timeout: 20_000 });
}

// The interviews module calls this when an interview ends. One job per interview.
export async function queueRecordingStitch(tx: Tx, organisationId: string, sessionId: string) {
  await enqueue({ type: "stitch_recording", idempotencyKey: `stitch_recording:${sessionId}`, payload: { organisationId, sessionId },
    dueAtUtc: new Date(Date.now() + stitchDelaySeconds * 1000) }, tx);
}

// Webhooks can be lost, so LiveKit's own list of egresses is the source for what was recorded.
async function reconcileSegments(tx: Tx, room: Room) {
  const listed = await listRoomRecordings(room.roomName);
  if (listed.some(item => item.state === "recording"))
    throw new AccessError("ACCESS_DENIED", "A recording file is still being written. Try this job again later.", 409);
  for (const recording of listed) await saveSegment(tx, room, recording);
  // LiveKit can report a failure after the file was uploaded, and it forgets an egress after a while.
  // The file in storage decides: with one, the segment is kept. Where LiveKit gave no times, the row's
  // creation (the moment recording was asked for) and the upload stand in for the start and the end.
  // Storage gives the upload time in whole seconds, so the end is taken as the end of that second.
  for (const row of await tx.recordingSegment.findMany({ where: { sessionId: room.sessionId, organisationId: room.organisationId, segmentStatus: { in: ["recording", "failed"] } } })) {
    const storedAt = await privateObjectStoredAt(row.objectKey);
    const startedAtUtc = row.startedAtUtc ?? row.createdAtUtc, endedAtUtc = row.endedAtUtc ?? (storedAt && new Date(storedAt.getTime() + 1000));
    const usable = storedAt !== undefined && endedAtUtc !== undefined && endedAtUtc > startedAtUtc;
    await tx.recordingSegment.update({ where: { id: row.id }, data: usable ? { segmentStatus: "ended", startedAtUtc, endedAtUtc } : { segmentStatus: "failed" } });
  }
}

const usableSegments = (tx: Tx, room: Pick<Room, "organisationId" | "sessionId">) => tx.recordingSegment.findMany({
  where: { organisationId: room.organisationId, sessionId: room.sessionId, segmentStatus: "ended", startedAtUtc: { not: null }, endedAtUtc: { not: null } },
  orderBy: { startedAtUtc: "asc" } });

// First call of the stitch job: what the runner must join, as short-lived private links.
export async function stitchPlan(receipt: Receipt) {
  const room = stitchJob.parse(await holdClaim(receipt, "stitch_recording", stitchLeaseSeconds));
  const segments = await database().$transaction(async tx => {
    const interview = await interviewForSession(room.organisationId, room.sessionId, tx);
    if (interview) await reconcileSegments(tx, interview);
    return usableSegments(tx, room);
  }, { timeout: 20_000 });
  return { segments: await Promise.all(segments.map(async segment => ({ url: await privateRecordingUrl(segment.objectKey, "download"),
      startedAtUtc: segment.startedAtUtc!.toISOString(), endedAtUtc: segment.endedAtUtc!.toISOString() }))),
    uploadUrl: await privateRecordingUrl(joinedKey(room.sessionId), "upload") };
}

// Second call: store the runner's result. A join that failed, or whose file is not in storage,
// keeps the segments as the recording.
export async function saveStitchResult(tx: Tx, payload: unknown, result: StitchResult) {
  const { organisationId, sessionId } = stitchJob.parse(payload);
  if (!(await usableSegments(tx, { organisationId, sessionId })).length) return;
  const stitched = result.recordingStatus === "stitched" && await privateObjectExists(joinedKey(sessionId));
  const data = { objectKey: stitched ? joinedKey(sessionId) : null, durationSeconds: result.durationSeconds, gaps: result.gaps,
    recordingStatus: stitched ? "stitched" : "segments_only" };
  await tx.recording.upsert({ where: { organisationId_sessionId: { organisationId, sessionId } }, update: data, create: { organisationId, sessionId, ...data } });
}

// The daily sweep. A storage failure keeps the row, so the next sweep still knows the file.
export async function expireRecordings(cutoff: Date, tx: Tx) {
  const dropSegments = async (where: Prisma.RecordingSegmentWhereInput) => {
    for (const segment of await tx.recordingSegment.findMany({ where, select: { id: true, objectKey: true } })) {
      await deletePrivateObject(segment.objectKey);
      await tx.recordingSegment.delete({ where: { id: segment.id } });
    }
  };
  // Where the join failed, the segments are the recording. They stay complete until their recording
  // row's date, and go together with it below.
  const fallback = (await tx.recording.findMany({ where: { objectKey: null }, select: { sessionId: true } })).map(row => row.sessionId);
  const expired = await tx.recordingSegment.findMany({ where: { createdAtUtc: { lte: cutoff }, sessionId: { notIn: fallback } }, select: { id: true, sessionId: true } });
  for (const segment of expired) {
    // The worker may have uploaded the joined file without its result reaching us, so no row names it.
    // Its key is fixed per interview. A joined file that a row does name waits for that row's own date.
    if (!(await tx.recording.count({ where: { sessionId: segment.sessionId } }))) await deletePrivateObject(joinedKey(segment.sessionId));
    await dropSegments({ id: segment.id });
  }
  for (const recording of await tx.recording.findMany({ where: { createdAtUtc: { lte: cutoff } }, select: { id: true, objectKey: true, sessionId: true } })) {
    // A fallback row names no joined file, so one left by an earlier upload goes here too.
    await deletePrivateObject(recording.objectKey ?? joinedKey(recording.sessionId));
    if (!recording.objectKey) await dropSegments({ sessionId: recording.sessionId });
    await tx.recording.delete({ where: { id: recording.id } });
  }
  await tx.livekitEvent.deleteMany({ where: { createdAtUtc: { lte: cutoff } } });
}

// Privacy: every file and row of one interview's recording. A file that is still being written
// would arrive after this, so the caller is told to wait and try again.
export async function eraseSessionRecordings(tx: Tx, organisationId: string, sessionId: string) {
  const interview = await interviewForSession(organisationId, sessionId, tx);
  const listed = interview ? await listRoomRecordings(interview.roomName) : [];
  if (listed.some(item => item.state === "recording"))
    throw new AccessError("ACCESS_DENIED", "A recording file is still being written. Try this job again later.", 409);
  const rows = await tx.recordingSegment.findMany({ where: { organisationId, sessionId }, select: { objectKey: true } });
  // LiveKit's list covers a file whose report never arrived. Only keys in this interview's folder are trusted.
  const keys = [joinedKey(sessionId), ...rows.map(row => row.objectKey), ...listed.map(item => item.objectKey).filter(key => key.startsWith(folder(sessionId)))];
  for (const key of new Set(keys)) await deletePrivateObject(key);
  await tx.recordingSegment.deleteMany({ where: { organisationId, sessionId } });
  await tx.recording.deleteMany({ where: { organisationId, sessionId } });
}
