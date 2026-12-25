import type { Prisma } from "@/generated/prisma/client";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { lockInterviewSession } from "@/server/candidates/interview-session.service";
import { enqueue } from "@/server/jobs/service";
import { buildInterviewPlan, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { interviewRoomReady } from "@/server/providers/livekit.provider";
import { readInvitedRole } from "@/server/roles/service";
import { closeRoomJob } from "./interview.contract";
import { interviewRole, openCall } from "./interview.service";

// The warm_start job, due 5 minutes before a booked start: opens the room and calls the interviewer in,
// so the first question does not wait for either. Joining does the same for whoever is not ready by then.
export async function warmStart(tx: Prisma.TransactionClient, payload: unknown) {
  const ids = closeRoomJob.parse(payload), { organisationId, sessionId } = ids;
  const current = await lockInterviewSession(organisationId, sessionId, tx), start = current?.scheduledStartUtc, end = current?.scheduledEndUtc;
  // Deleted, withdrawn, already started or over, or no resume yet: there is nothing to prepare.
  if (!current || !start || !end || current.status !== "Not started" || end <= new Date() || !current.resumeText || !hasCurrentConsent(current.consent)) return;
  const role = await interviewRole(ids, current, tx), invited = await readInvitedRole(organisationId, current.candidate.roleId);
  if (!role || !invited) return;
  const existing = await tx.interview.findUnique({ where: { organisationId_sessionId: ids } });
  if (existing && await interviewRoomReady(existing.roomName)) return;
  const plan = await readInterviewPlan(organisationId, sessionId, role.durationSeconds, role.rubric, tx);
  if (plan) return void await openCall(ids, current, role, invited.title, plan, start, end, tx);
  // One last try at a missing plan. The room is a second job, so a LiveKit failure cannot throw a paid plan away.
  try { await buildInterviewPlan(tx, ids); }
  catch (error) { return console.error(JSON.stringify({ event: "last_plan_failed", errorType: error instanceof Error ? error.name : "unknown" })); }
  await enqueue({ type: "warm_start", idempotencyKey: `warm_start:${sessionId}:planned`, payload: ids }, tx);
}
