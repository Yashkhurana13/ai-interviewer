import { database } from "@/server/core/database";
import { candidateAttempts } from "@/server/candidates/candidates.service";
import { jobGaveUp } from "@/server/jobs/service";
import type { readRole } from "@/server/roles/service";
import { interviewPlanSchema } from "./interview-plan.contract";
import { readApprovedRubric } from "./interview-plan.service";

type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;

// The plan of the candidate's latest interview, for reading only. `state` says which of these the screen
// shows: waiting (no resume yet), building, failed (every planned try was used), removed (its words were
// deleted), none (the interview ended without a plan) or ready. Null when the role has no such candidate.
export async function readCandidatePlan(role: Role, candidateId: string) {
  const candidate = await candidateAttempts(role, candidateId);
  if (!candidate) return null;
  const session = candidate.sessions.at(-1), client = database();
  const head = { candidate: { id: candidate.id, name: candidate.name }, durationSeconds: role.durationSeconds };
  if (!session) return { ...head, state: "waiting" as const, booked: null, rubricVersion: null };
  const rubric = await readApprovedRubric(role.organisationId, role.id, session.rubricVersionId, role.durationSeconds, client);
  const base = { ...head, rubricVersion: rubric?.version ?? null,
    booked: session.scheduledStartUtc && session.scheduledEndUtc ? { startAtUtc: session.scheduledStartUtc, endAtUtc: session.scheduledEndUtc } : null };
  const saved = await client.interviewPlan.findUnique({ where: { organisationId_sessionId: { organisationId: role.organisationId, sessionId: session.id } } });
  if (saved && (!saved.plan || saved.deletedAtUtc || saved.expiresAtUtc <= new Date())) return { ...base, state: "removed" as const };
  if (saved && rubric) {
    const { topics, reserveBank } = interviewPlanSchema.parse(saved.plan), { intro, close } = rubric.rubric.sectionMinutes;
    return { ...base, state: "ready" as const, topics, reserveBank, introMinutes: intro, closingMinutes: close,
      built: { atUtc: saved.createdAtUtc, prompt: saved.promptHash.slice(0, 8), model: saved.plannerModel } };
  }
  if (session.endedAtUtc) return { ...base, state: "none" as const };
  if (!session.resumeUploadedAtUtc) return { ...base, state: "waiting" as const };
  return { ...base, state: await jobGaveUp(`build_plan:${session.id}`) ? "failed" as const : "building" as const, resumeAtUtc: session.resumeUploadedAtUtc };
}

// Whether an interview has its plan: "failed" when there is none and the last planned try has been used.
export async function planProgress(organisationId: string, sessionId: string): Promise<"ready" | "building" | "failed"> {
  if (await database().interviewPlan.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } }, select: { id: true } })) return "ready";
  return await jobGaveUp(`build_plan:${sessionId}`) ? "failed" : "building";
}
