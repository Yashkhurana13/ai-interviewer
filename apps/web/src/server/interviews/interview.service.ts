import { randomBytes } from "node:crypto";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { requireCandidateAccess } from "@/server/candidates/candidate-access.service";
import { hasCurrentConsent, requireCapturePermission } from "@/server/candidates/consent.service";
import { lockInterviewSession, markInterviewLeft, markInterviewStarted } from "@/server/candidates/interview-session.service";
import { readApprovedRubric, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { closeInterviewRoom, interviewRoomPass, openInterviewRoom } from "@/server/providers/livekit.provider";
import { readPlanningRole } from "@/server/roles/service";
import { interviewDispatch, sha256 } from "./dispatch";

const refused = (message: string, status: number) => new AccessError("ACCESS_DENIED", message, status);
const ended = () => refused("This interview has ended. Ask the person who invited you for a new link.", 410);

// Starts the session once, then hands this browser a pass for its room. Repeating it rejoins.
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
      return { ...room, roomName: existing.roomName, endAtUtc: existing.endAtUtc };
    }
    if (!current.resumeText) throw refused("Upload your resume before you join the interview.", 409);
    const plan = await readInterviewPlan(organisationId, sessionId, durationSeconds, rubric, tx);
    if (!plan) throw refused("Your interview is still being prepared. This page tries again by itself.", 503);

    const startedAt = new Date(), endAt = new Date(startedAt.getTime() + durationSeconds * 1000);
    const roomName = `int-${sessionId}`, agentToken = randomBytes(32).toString("base64url");
    const { versions, dispatch } = await interviewDispatch({ sessionId, roomName, candidateName, resumeText: current.resumeText,
      role: { title: role.title, jobDescription }, endAt, agentToken, rubric, plan,
      consent: current.consent as Parameters<typeof interviewDispatch>[0]["consent"] });
    await tx.interview.create({ data: { organisationId, sessionId, roomName, endAtUtc: endAt, agentTokenHash: sha256(agentToken), versions } });
    await markInterviewStarted(organisationId, sessionId, startedAt, endAt, tx);
    // Last, so a LiveKit failure saves nothing and the next try starts clean.
    await openInterviewRoom(roomName, durationSeconds, JSON.stringify(dispatch));
    return { ...room, roomName, endAtUtc: endAt };
  }, { timeout: 20_000 });

  const { roomName, endAtUtc, ...room } = joined, now = new Date();
  const accessUntil = invite.expiresAtUtc > endAtUtc ? invite.expiresAtUtc : endAtUtc;
  return { accessUntil, sessionId, ...room, endAtUtc: endAtUtc.toISOString(), serverNowUtc: now.toISOString(),
    ...await interviewRoomPass(roomName, `cand-${candidateId}`, Math.ceil((endAtUtc.getTime() - now.getTime()) / 1000)) };
}

// Stopping does not need consent: it must always work. Repeating it is harmless.
export async function leaveInterview(token: string, browserSecret: string | undefined, id: string) {
  const { session } = await requireCandidateAccess(token, browserSecret, id);
  const { organisationId, id: sessionId } = session;
  const interview = await database().$transaction(async tx => {
    await lockInterviewSession(organisationId, sessionId, tx);
    await markInterviewLeft(organisationId, sessionId, tx);
    return tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  });
  // The session is already ended. The interviewer sees the room close and saves what it has.
  if (interview) await closeInterviewRoom(interview.roomName);
  return { left: true };
}
