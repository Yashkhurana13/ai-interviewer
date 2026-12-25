import type { Prisma } from "@/generated/prisma/client";
import { hasCurrentConsent } from "@/server/candidates/consent.service";
import { lockInterviewSession } from "@/server/candidates/interview-session.service";
import { enqueue } from "@/server/jobs/service";
import { buildInterviewPlan, readInterviewPlan } from "@/server/plans/interview-plan.service";
import { interviewerWaiting } from "@/server/providers/livekit.provider";
import { readInvitedRole } from "@/server/roles/service";
import { warmStartJob } from "./interview.contract";
import { interviewRole, openCall } from "./interview.service";

// The warm_start job, due 5 minutes before a booked start: opens the room and calls the interviewer in,
// so the first question does not wait for either. Joining does the same for whoever is not ready by then.
// A minute later the next job looks for the interviewer in the room and calls again if nobody came: three
// calls at most, 5, 4 and 3 minutes before the start, and a last look that only reports.
const calls = 3;
export async function warmStart(tx: Prisma.TransactionClient, payload: unknown) {
  const { attempt, ...ids } = warmStartJob.parse(payload), { organisationId, sessionId } = ids;
  const current = await lockInterviewSession(organisationId, sessionId, tx), start = current?.scheduledStartUtc, end = current?.scheduledEndUtc;
  // Deleted, withdrawn, already started or over, or no resume yet: there is nothing to prepare.
  if (!current || !start || !end || current.status !== "Not started" || end <= new Date() || !current.resumeText || !hasCurrentConsent(current.consent)) return;
  const existing = await tx.interview.findUnique({ where: { organisationId_sessionId: ids } });
  if (existing && await interviewerWaiting(existing.roomName)) return;
  if (attempt > calls) return console.error(JSON.stringify({ event: "interviewer_absent", sessionId }));
  const role = await interviewRole(ids, current, tx), invited = await readInvitedRole(organisationId, current.candidate.roleId);
  if (!role || !invited) return;
  const plan = await readInterviewPlan(organisationId, sessionId, role.durationSeconds, role.rubric, tx);
  if (plan) {
    await openCall(ids, current, role, invited.title, plan, start, end, tx);
    // Late after an outage, the interviewer still gets half a minute to arrive.
    const dueAtUtc = new Date(Math.max(start.getTime() - (5 - attempt) * 60_000, Date.now() + 30_000));
    return void await enqueue({ type: "warm_start", idempotencyKey: `warm_start:${sessionId}:${attempt + 1}`, payload: { ...ids, attempt: attempt + 1 }, dueAtUtc }, tx);
  }
  // One last try at a missing plan. The room is a second job, so a LiveKit failure cannot throw a paid plan away.
  try { await buildInterviewPlan(tx, ids); }
  catch (error) { return console.error(JSON.stringify({ event: "last_plan_failed", errorType: error instanceof Error ? error.name : "unknown" })); }
  await enqueue({ type: "warm_start", idempotencyKey: `warm_start:${sessionId}:planned`, payload: ids }, tx);
}
