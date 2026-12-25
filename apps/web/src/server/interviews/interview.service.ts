import { randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { enqueue } from "@/server/jobs/service";
import { requireCandidateAccess } from "@/server/candidates/candidate-access.service";
import { hasCurrentConsent, refuseConsent, requireCapturePermission } from "@/server/candidates/consent.service";
import { lockInterviewSession, markInterviewLeft, markInterviewStarted } from "@/server/candidates/interview-session.service";
import { readApprovedRubric, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { closeInterviewRoom, interviewRoomPass, interviewRoomReady, openInterviewRoom } from "@/server/providers/livekit.provider";
import { queueRecordingStitch } from "@/server/recordings/recording.service";
import { readPlanningRole } from "@/server/roles/service";
import { interviewDispatch, sha256 } from "./dispatch";
import { endPushGraceSeconds } from "./end.service";
import { closeRoomJob } from "./interview.contract";

const refused = (message: string, status: number) => new AccessError("ACCESS_DENIED", message, status);
const ended = () => refused("This interview has ended. Ask the person who invited you for a new link.", 410);

// Starts the session once, then hands this browser a pass for its room. Repeating it rejoins,
// and a room that LiveKit lost is opened again with a new call for the interviewer.
export async function joinInterview(token: string, browserSecret: string | undefined) {
  const { invite, role, session } = await requireCapturePermission(token, browserSecret);
  const { organisationId, candidateId, id: sessionId } = session;
  const { roleId, name: candidateName } = invite.candidate;
  const joined = await database().$transaction(async tx => {
    // A second tab waits for this lock and then reuses the first tab's room.
    const current = await lockInterviewSession(organisationId, sessionId, tx);
    if (!current || current.endedAtUtc || !["Not started", "In progress"].includes(current.status)) throw ended();
    if (!hasCurrentConsent(current.consent)) throw refused("Review and accept the current consent notice before continuing.", 403);
    // A booked interview keeps its booked start and end, however late the candidate joins.
    const { scheduledStartUtc: bookedStart, scheduledEndUtc: bookedEnd } = current;
    if (bookedStart && bookedStart > new Date()) throw refused("Your interview has not started yet. Open this page again at your booked time.", 409);
    if (bookedEnd && bookedEnd <= new Date()) throw ended();
    const facts = await readPlanningRole(organisationId, roleId, tx);
    const approved = facts && await readApprovedRubric(organisationId, roleId, session.rubricVersionId, facts.durationSeconds, tx);
    if (!facts || !approved) throw refused("The questions for this role are not approved yet. Ask the person who invited you.", 409);
    const { durationSeconds, jobDescription } = facts, { rubric } = approved;
    const room = { durationSeconds, sectionMinutes: rubric.sectionMinutes };

    const existing = await tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
    if (existing) {
      if (existing.endAtUtc <= new Date()) throw ended();
      if (await interviewRoomReady(existing.roomName)) return { ...room, roomName: existing.roomName, endAtUtc: existing.endAtUtc };
    }
    if (!current.resumeText) throw refused("Upload your resume before you join the interview.", 409);
    const plan = await readInterviewPlan(organisationId, sessionId, durationSeconds, rubric, tx);
    if (!plan) throw refused("Your interview is still being prepared. This page tries again by itself.", 503);

    const startedAt = new Date(), endAt = existing?.endAtUtc ?? bookedEnd ?? new Date(startedAt.getTime() + durationSeconds * 1000);
    const roomName = `int-${sessionId}`, agentToken = randomBytes(32).toString("base64url");
    const { versions, dispatch } = await interviewDispatch({ sessionId, roomName, candidateName, resumeText: current.resumeText,
      role: { title: role.title, jobDescription }, endAt, agentToken, rubric, plan,
      consent: current.consent as Parameters<typeof interviewDispatch>[0]["consent"] });
    if (existing) await tx.interview.update({ where: { id: existing.id, organisationId }, data: { agentTokenHash: sha256(agentToken), versions } });
    else {
      await tx.interview.create({ data: { organisationId, sessionId, roomName, endAtUtc: endAt, agentTokenHash: sha256(agentToken), versions } });
      await markInterviewStarted(organisationId, sessionId, startedAt, endAt, tx);
      // If the interviewer never reports the end, this marks the interview Failed and closes the room.
      await enqueue({ type: "end_watchdog", idempotencyKey: `end_watchdog:${sessionId}`, payload: { organisationId, sessionId },
        dueAtUtc: new Date(endAt.getTime() + endPushGraceSeconds * 1000) }, tx);
    }
    // Last, so a LiveKit failure saves nothing and the next try starts clean.
    await openInterviewRoom(roomName, Math.ceil((endAt.getTime() - startedAt.getTime()) / 1000), JSON.stringify(dispatch));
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
