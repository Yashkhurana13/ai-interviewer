import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { candidateSessions, deletionRequests, erasePerson, withdrawCandidate } from "@/server/candidates/closing.service";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import type { requirePrincipal } from "@/server/core/principal";
import { eraseCandidateEmails } from "@/server/email/delivery.service";
import { closeInterviewRooms, eraseInterviews } from "@/server/interviews/end.service";
import { enqueue, eraseSessionJobs } from "@/server/jobs/service";
import { eraseSessionPlan } from "@/server/plans/interview-plan.service";
import { eraseSessionRecordings } from "@/server/recordings/recording.service";
import { anonymiseScorecards, eraseScorecards } from "@/server/scoring/scoring.service";

type Principal = Awaited<ReturnType<typeof requirePrincipal>>;
// The word is typed by the owner. It is the explicit confirmation of a step that cannot be undone.
export const deletionInput = z.strictObject({ candidateId: z.uuid(), confirm: z.literal("delete") });
const eraseJob = z.strictObject({ organisationId: z.uuid(), candidateId: z.uuid(), keepAnonymous: z.boolean() });

export function requireAdmin(principal: Principal) {
  if (principal.role !== "admin") throw new AccessError("ACCESS_DENIED", "Only an organisation admin can do this.", 403);
}

export async function listDeletionRequests(principal: Principal) {
  requireAdmin(principal);
  return deletionRequests(principal.organisation.id);
}

// One erase job per candidate and kind. Asking again returns the state of the same job.
export async function queueErase(tx: Prisma.TransactionClient, organisationId: string, candidateId: string, keepAnonymous: boolean) {
  const job = await enqueue({ type: "erase_candidate", idempotencyKey: `erase_candidate:${candidateId}:${keepAnonymous ? "anonymous" : "all"}`,
    payload: { organisationId, candidateId, keepAnonymous } }, tx);
  return job.jobStatus === "completed";
}

// The owner carries out a deletion request. Access ends with this call. The data is removed by a job
// that is tried until it succeeds, so calling again only reports how far it is.
export async function deleteCandidate(principal: Principal, candidateId: string) {
  requireAdmin(principal);
  const organisationId = principal.organisation.id;
  const { sessionIds, done } = await database().$transaction(async tx => {
    const sessionIds = await withdrawCandidate(organisationId, candidateId, principal.id, tx);
    if (!sessionIds) throw new AccessError("ACCESS_DENIED", "This candidate is unavailable. Check the candidate id.", 404);
    return { sessionIds, done: await queueErase(tx, organisationId, candidateId, false) };
  });
  // A live call ends now when the room server answers. The job closes the room again and insists.
  if (!done) await closeInterviewRooms(organisationId, sessionIds).catch(() => {});
  return { candidateId, status: done ? "deleted" : "deleting" };
}

// The erase_candidate job. Rooms first, so nothing new is said or recorded; then every held copy.
// Each step can be repeated, and a failure rolls back the rows that say where the files are.
export async function eraseCandidate(tx: Prisma.TransactionClient, payload: unknown) {
  const { organisationId, candidateId, keepAnonymous } = eraseJob.parse(payload);
  const sessionIds = await candidateSessions(organisationId, candidateId, tx, true);
  await eraseInterviews(organisationId, sessionIds, keepAnonymous, tx);
  await eraseSessionJobs(sessionIds, tx);
  for (const sessionId of sessionIds) {
    await eraseSessionRecordings(tx, organisationId, sessionId);
    await eraseSessionPlan(organisationId, sessionId, tx);
  }
  await (keepAnonymous ? anonymiseScorecards : eraseScorecards)(sessionIds, tx);
  // The encrypted link and the delivery status. A send that is still queued then finds nothing to send.
  await eraseCandidateEmails(organisationId, candidateId, tx);
  await erasePerson(organisationId, candidateId, keepAnonymous, tx);
}
