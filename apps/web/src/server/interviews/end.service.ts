import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { lockInterviewSession, markInterviewEnded, markMissedSessions } from "@/server/candidates/interview-session.service";
import { enqueue } from "@/server/jobs/service";
import { closeInterviewRoom } from "@/server/providers/livekit.provider";
import { queueRecordingStitch } from "@/server/recordings/recording.service";
import { queueScoring } from "@/server/scoring/scoring.service";
import { sha256 } from "./dispatch";
import { closeRoomJob, endPush } from "./interview.contract";

// How long after the booked end the interviewer may still send its transcript (LLD AGENT_TOKEN_GRACE_SECONDS),
// and how long the watchdog waits before it calls a silent interview failed (END_PUSH_GRACE_SECONDS).
const tokenGraceSeconds = 3600;
export const endPushGraceSeconds = 300;
const refused = (message: string, status: number) => new AccessError("ACCESS_DENIED", message, status);

// Who is calling, checked before anything of theirs is read: only the interviewer of this one
// interview, and only until an hour after its booked end.
export async function authenticateEndPush(sessionId: string, token: string | undefined) {
  const interview = /^[0-9a-f-]{36}$/.test(sessionId) ? await database().interview.findFirst({ where: { sessionId } }) : null;
  const hash = Buffer.from(sha256(token ?? ""));
  if (!interview || !token || !timingSafeEqual(hash, Buffer.from(interview.agentTokenHash))
      || Date.now() > interview.endAtUtc.getTime() + tokenGraceSeconds * 1000) throw refused("This interview token is not accepted.", 401);
  return interview;
}

// The interviewer's one push at the end of a call. A repeat changes nothing, and the end is saved
// before the room closes, so a late join cannot open the interview again.
export async function acceptEndPush(interview: Awaited<ReturnType<typeof authenticateEndPush>>, body: unknown) {
  const { organisationId, sessionId } = interview;
  const parsed = endPush.safeParse(body);
  if (!parsed.success || parsed.data.sessionId !== sessionId) throw refused("Send the end of the interview in the agreed format.", 400);
  const { startedAt, endedAt, transcript, topics, events, usage } = parsed.data;
  await database().$transaction(async tx => {
    const current = await lockInterviewSession(organisationId, sessionId, tx);
    // Deleted, or consent withdrawn since: nothing more is kept, and the interviewer drops its copy.
    if (!current || !hasCurrentConsent(current.consent)) throw refused("This interview's data is no longer kept.", 410);
    if (await tx.interviewResult.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } })) return;
    // One end status per interview: a candidate who pressed Stop first has Left, whatever the
    // interviewer had decided by then. The transcript is kept either way.
    const stopped = current.status === "Left";
    const endStatus = stopped ? "Left" : parsed.data.endStatus, endedReason = stopped ? "candidate_ended" : parsed.data.endedReason;
    await tx.interviewResult.create({ data: { organisationId, sessionId, endStatus, endedReason, startedAtUtc: new Date(startedAt),
      endedAtUtc: new Date(endedAt), transcript, topics, events: events as Prisma.InputJsonValue, usage } });
    await markInterviewEnded(organisationId, sessionId, endStatus, new Date(endedAt), tx);
    await queueRecordingStitch(tx, organisationId, sessionId);
    await queueScoring(tx, organisationId, sessionId);
  }, { timeout: 20_000 });
  // The watchdog closes the room if this fails.
  await closeInterviewRoom(interview.roomName).catch(() => {});
  return { accepted: true };
}

// The interview's fixed end time, or null if it never started.
export async function bookedInterviewEnd(organisationId: string, sessionId: string) {
  return (await database().interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } }))?.endAtUtc ?? null;
}

// The end_watchdog job, due after the booked end. No transcript by then means the interviewer failed.
export async function endWatchdog(tx: Prisma.TransactionClient, payload: unknown) {
  const { organisationId, sessionId } = closeRoomJob.parse(payload);
  await markMissedSessions(tx);
  const current = await lockInterviewSession(organisationId, sessionId, tx);
  const interview = await tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  if (!current || !interview) return;
  // Missed: a room was prepared and nobody came. There is nothing to join or score; only the room is closed.
  const missed = current.status === "Missed";
  if (!missed && !await tx.interviewResult.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } }))
    await markInterviewEnded(organisationId, sessionId, "Failed", interview.endAtUtc, tx);
  if (!missed) await queueRecordingStitch(tx, organisationId, sessionId);
  // The status is saved whether or not the room server answers. A room that could not be closed
  // gets another try in a minute, for as long as it takes.
  await closeInterviewRoom(interview.roomName).catch(() => enqueue({ type: "end_watchdog", idempotencyKey: `end_watchdog:${sessionId}:${randomUUID()}`,
    payload: { organisationId, sessionId }, dueAtUtc: new Date(Date.now() + 60_000) }, tx));
}

// The no_show job, due at each booked end and every hour: marks who never joined, and closes the room
// that was waiting for them. If the room server does not answer, the watchdog closes it 5 minutes later.
export async function noShow(tx: Prisma.TransactionClient, payload: unknown) {
  await markMissedSessions(tx);
  const ids = closeRoomJob.safeParse(payload).data;
  if (!ids || (await lockInterviewSession(ids.organisationId, ids.sessionId, tx))?.status !== "Missed") return;
  const interview = await tx.interview.findUnique({ where: { organisationId_sessionId: ids } });
  if (interview) await closeInterviewRoom(interview.roomName).catch(() => {});
}

// Retention: the transcript is deleted with the interview's other records. Returns the interviews
// it deleted, so records that quote the transcript go in the same sweep.
export async function eraseExpiredResults(cutoff: Date, tx: Prisma.TransactionClient) {
  const expired = await tx.interviewResult.findMany({ where: { endedAtUtc: { lte: cutoff }, createdAtUtc: { lte: cutoff } }, select: { id: true, sessionId: true } });
  await tx.interviewResult.deleteMany({ where: { id: { in: expired.map(item => item.id) } } });
  return expired.map(item => item.sessionId);
}

// Privacy: closes the rooms of these interviews. Throws when the room server cannot be reached.
export async function closeInterviewRooms(organisationId: string, sessionIds: string[], tx: Prisma.TransactionClient = database()) {
  const interviews = await tx.interview.findMany({ where: { organisationId, sessionId: { in: sessionIds } }, select: { id: true, roomName: true } });
  for (const interview of interviews) await closeInterviewRoom(interview.roomName);
  return interviews.map(interview => interview.id);
}

// Privacy: after the rooms are closed, later reports about them are ignored and the saved ends go.
// For a closed role the record stays without its words: free text cannot be made anonymous safely.
export async function eraseInterviews(organisationId: string, sessionIds: string[], keepAnonymous: boolean, tx: Prisma.TransactionClient) {
  const closed = await closeInterviewRooms(organisationId, sessionIds, tx);
  await tx.interview.updateMany({ where: { id: { in: closed }, deletedAtUtc: null }, data: { deletedAtUtc: new Date() } });
  const where = { organisationId, sessionId: { in: sessionIds } };
  if (!keepAnonymous) return void await tx.interviewResult.deleteMany({ where });
  for (const result of await tx.interviewResult.findMany({ where, select: { id: true, topics: true } })) {
    const topics = (result.topics as { id: string; status: string; crossUsed?: number }[]).map(({ id, status, crossUsed }) => ({ id, status, crossUsed }));
    await tx.interviewResult.update({ where: { id: result.id }, data: { transcript: [], topics, events: [] } });
  }
}
