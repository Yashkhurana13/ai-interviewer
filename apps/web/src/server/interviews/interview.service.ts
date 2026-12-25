import { randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { enqueue } from "@/server/jobs/service";
import { requireCandidateAccess } from "@/server/candidates/candidate-access.service";
import { hasCurrentConsent, refuseConsent, requireCapturePermission } from "@/server/candidates/consent.service";
import { lockInterviewSession, markInterviewLeft, markInterviewStarted } from "@/server/candidates/interview-session.service";
import { readApprovedRubric, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { closeInterviewRoom, interviewRoomPass, interviewRoomReady, interviewerWaiting, openInterviewRoom } from "@/server/providers/livekit.provider";
import { queueRecordingStitch } from "@/server/recordings/recording.service";
import { readPlanningRole } from "@/server/roles/service";
import { interviewDispatch, sha256 } from "./dispatch";
import { endPushGraceSeconds } from "./end.service";
import { closeRoomJob } from "./interview.contract";

const refused = (message: string, status: number) => new AccessError("ACCESS_DENIED", message, status);
const ended = () => refused("This interview has ended. Ask the person who invited you for a new link.", 410);

type Current = NonNullable<Awaited<ReturnType<typeof lockInterviewSession>>>;
type Ids = { organisationId: string; sessionId: string };

// The approved rubric this interview is pinned to, and what the interviewer is told about the role.
export async function interviewRole({ organisationId }: Ids, current: Current, tx: Prisma.TransactionClient) {
  const facts = await readPlanningRole(organisationId, current.candidate.roleId, tx);
  const approved = facts && await readApprovedRubric(organisationId, current.candidate.roleId, current.rubricVersionId, facts.durationSeconds, tx);
  return facts && approved && { ...facts, rubric: approved.rubric };
}

// Opens the room and calls the interviewer into it with the saved plan. Opening it again replaces the
// room, its call and the interviewer's token; the end saved the first time stays.
export async function openCall(ids: Ids, current: Current, role: NonNullable<Awaited<ReturnType<typeof interviewRole>>>, roleTitle: string,
  plan: NonNullable<Awaited<ReturnType<typeof readInterviewPlan>>>, startAt: Date, endAt: Date, tx: Prisma.TransactionClient) {
  const { organisationId, sessionId } = ids, roomName = `int-${sessionId}`, agentToken = randomBytes(32).toString("base64url");
  const { versions, dispatch } = await interviewDispatch({ sessionId, roomName, candidateName: current.candidate.name, resumeText: current.resumeText!,
    role: { title: roleTitle, jobDescription: role.jobDescription }, startAt, endAt, agentToken, rubric: role.rubric, plan,
    consent: current.consent as Parameters<typeof interviewDispatch>[0]["consent"] });
  const saved = { agentTokenHash: sha256(agentToken), versions };
  await tx.interview.upsert({ where: { organisationId_sessionId: { organisationId, sessionId } }, update: saved, create: { organisationId, sessionId, roomName, endAtUtc: endAt, ...saved } });
  // Last, so a LiveKit failure saves nothing and the next try starts clean.
  await openInterviewRoom(roomName, Math.ceil((endAt.getTime() - Date.now()) / 1000), JSON.stringify(dispatch));
  return roomName;
}

// Starts the session once, then hands this browser a pass for its room. A booked interview's room is
// usually open already; if not, or if no interviewer came to it, it is opened here. Repeating it rejoins, and a room that LiveKit
// lost is opened again with a new call for the interviewer.
export async function joinInterview(token: string, browserSecret: string | undefined) {
  const { invite, role, session } = await requireCapturePermission(token, browserSecret);
  const { organisationId, candidateId, id: sessionId } = session, ids = { organisationId, sessionId };
  const joined = await database().$transaction(async tx => {
    // A second tab waits for this lock and then reuses the first tab's room.
    const current = await lockInterviewSession(organisationId, sessionId, tx);
    if (!current || current.endedAtUtc || !["Not started", "In progress"].includes(current.status)) throw ended();
    if (!hasCurrentConsent(current.consent)) throw refused("Review and accept the current consent notice before continuing.", 403);
    // A booked interview keeps its booked start and end, however late the candidate joins.
    const { scheduledStartUtc: bookedStart, scheduledEndUtc: bookedEnd } = current, now = new Date();
    if (bookedStart && bookedStart > now) throw refused("Your interview has not started yet. Open this page again at your booked time.", 409);
    if (bookedEnd && bookedEnd <= now) throw ended();
    const approved = await interviewRole(ids, current, tx);
    if (!approved) throw refused("The questions for this role are not approved yet. Ask the person who invited you.", 409);
    const { durationSeconds, rubric } = approved, room = { durationSeconds, sectionMinutes: rubric.sectionMinutes };

    const existing = await tx.interview.findUnique({ where: { organisationId_sessionId: ids } });
    if (existing && existing.endAtUtc <= now) throw ended();
    const endAt = existing?.endAtUtc ?? bookedEnd ?? new Date(now.getTime() + durationSeconds * 1000), open = existing && await interviewRoomReady(existing.roomName)
      && (current.status !== "Not started" || await interviewerWaiting(existing.roomName));
    const plan = open ? null : await readInterviewPlan(organisationId, sessionId, durationSeconds, rubric, tx);
    if (!open && !current.resumeText) throw refused("Upload your resume before you join the interview.", 409);
    if (!open && !plan) throw refused("Your interview is still being prepared. This page tries again by itself.", 503);
    if (current.status === "Not started") {
      await markInterviewStarted(organisationId, sessionId, now, endAt, tx);
      // If the interviewer never reports the end, this marks the interview Failed and closes the room.
      await enqueue({ type: "end_watchdog", idempotencyKey: `end_watchdog:${sessionId}`, payload: ids,
        dueAtUtc: new Date(endAt.getTime() + endPushGraceSeconds * 1000) }, tx);
    }
    const roomName = plan ? await openCall(ids, current, approved, role.title, plan, bookedStart ?? now, endAt, tx) : existing!.roomName;
    return { ...room, roomName, endAtUtc: endAt };
  }, { timeout: 30_000 });

  const { roomName, endAtUtc, ...room } = joined, now = new Date();
  const accessUntil = invite.expiresAtUtc > endAtUtc ? invite.expiresAtUtc : endAtUtc;
  return { accessUntil, sessionId, ...room, endAtUtc: endAtUtc.toISOString(), serverNowUtc: now.toISOString(),
    ...await interviewRoomPass(roomName, `cand-${candidateId}`, Math.ceil((endAtUtc.getTime() - now.getTime()) / 1000)) };
}

// Stopping does not need consent: it must always work. Repeating it is harmless.
export async function leaveInterview(token: string, browserSecret: string | undefined, id: string) {
  const { session } = await requireCandidateAccess(token, browserSecret, id);
  const { organisationId, id: sessionId } = session;
  await database().$transaction(async tx => {
    await lockInterviewSession(organisationId, sessionId, tx);
    const interview = await tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
    // Before Left is saved: if the room cannot close, the interview stays open and the candidate tries again.
    // The interviewer sees the room close and saves what it has.
    if (interview) await closeInterviewRoom(interview.roomName);
    await markInterviewLeft(organisationId, sessionId, tx);
    // The room is closed, so its recording files are complete and can be joined.
    if (interview) await queueRecordingStitch(tx, organisationId, sessionId);
  }, { timeout: 20_000 });
  return { left: true };
}

// LiveKit cannot revoke a pass, but no pass opens a deleted room. The job that closes it commits
// with the refusal, so it is retried even if LiveKit is out of reach or this process stops.
export async function withdrawConsent(token: string, browserSecret: string | undefined, id: string) {
  let roomName: string | undefined;
  const result = await refuseConsent(token, browserSecret, id, async (tx, { organisationId, id: sessionId }) => {
    // The refusal waited for any join in progress, so this sees the room that join made.
    const interview = await tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
    if (!interview) return;
    roomName = interview.roomName;
    await enqueue({ type: "close_room", idempotencyKey: `close_room:${randomUUID()}`, payload: { organisationId, sessionId } }, tx);
  });
  // Close at once when possible. A failure is logged by the provider and left to the job.
  if (roomName) await closeInterviewRoom(roomName).catch(() => {});
  return result;
}

// The close_room job. A failure is retried until LiveKit confirms the room is gone, with no
// deadline or attempt limit: a participant already connected stays after their pass expires.
export async function closeWithdrawnRoom(tx: Prisma.TransactionClient, payload: unknown) {
  const { organisationId, sessionId } = closeRoomJob.parse(payload);
  const current = await lockInterviewSession(organisationId, sessionId, tx);
  // Consent given again since: the room is wanted.
  if (hasCurrentConsent(current?.consent ?? null)) return;
  const interview = await tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  if (!interview) return;
  await closeInterviewRoom(interview.roomName);
}
