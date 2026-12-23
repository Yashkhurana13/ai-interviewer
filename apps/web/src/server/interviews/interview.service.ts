import { randomBytes } from "node:crypto";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { requireCandidateAccess } from "@/server/candidates/candidate-access.service";
import { hasCurrentConsent, refuseConsent, requireCapturePermission } from "@/server/candidates/consent.service";
import { lockInterviewSession, markInterviewLeft, markInterviewStarted } from "@/server/candidates/interview-session.service";
import { readApprovedRubric, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { closeInterviewRoom, interviewRoomPass, interviewRoomReady, openInterviewRoom } from "@/server/providers/livekit.provider";
import { readPlanningRole } from "@/server/roles/service";
import { interviewDispatch, sha256 } from "./dispatch";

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

    const startedAt = new Date(), endAt = existing?.endAtUtc ?? new Date(startedAt.getTime() + durationSeconds * 1000);
    const roomName = `int-${sessionId}`, agentToken = randomBytes(32).toString("base64url");
    const { versions, dispatch } = await interviewDispatch({ sessionId, roomName, candidateName, resumeText: current.resumeText,
      role: { title: role.title, jobDescription }, endAt, agentToken, rubric, plan,
      consent: current.consent as Parameters<typeof interviewDispatch>[0]["consent"] });
    if (existing) await tx.interview.update({ where: { id: existing.id, organisationId }, data: { agentTokenHash: sha256(agentToken), versions } });
    else {
      await tx.interview.create({ data: { organisationId, sessionId, roomName, endAtUtc: endAt, agentTokenHash: sha256(agentToken), versions } });
      await markInterviewStarted(organisationId, sessionId, startedAt, endAt, tx);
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
  }, { timeout: 20_000 });
  return { left: true };
}

// Withdrawn consent closes the room itself: LiveKit cannot revoke a pass, but no pass opens a
// deleted room. A join in progress holds the row lock, so the refusal waits and then sees its room.
export async function withdrawConsent(token: string, browserSecret: string | undefined, id: string) {
  const result = await refuseConsent(token, browserSecret, id);
  const { session: { organisationId, id: sessionId } } = await requireCandidateAccess(token, browserSecret, id);
  const interview = await database().interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  if (interview) await closeInterviewRoom(interview.roomName).catch(() => {
    throw refused("Your choice is saved, but we could not close the interview room. Choose “I do not agree” again.", 502);
  });
  return result;
}
