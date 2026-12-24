import type { z } from "zod";
import { database } from "@/server/core/database";
import { retentionDays } from "@/server/jobs/config";
import type { closingInput } from "./candidate.contract";
import { requireCandidateAccess } from "./candidate-access.service";

// What the closing screen shows. `bookedEnd` is the interview's fixed end time, if it started:
// once that has passed the interview is over for the candidate, whether or not the interviewer has reported.
export async function readClosing(token: string, browserSecret: string | undefined,
    bookedEnd: (organisationId: string, sessionId: string) => Promise<Date | null>) {
  const { invite, session } = await requireCandidateAccess(token, browserSecret);
  const { organisationId, id: sessionId } = session;
  const feedback = await database().closingFeedback.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  const booked = await bookedEnd(organisationId, sessionId), started = session.startedAtUtc;
  const ended = session.endedAtUtc ?? (!["Not started", "In progress"].includes(session.status) ? session.updatedAtUtc
    : booked && booked <= new Date() ? booked : null);
  return {
    sessionId, firstName: invite.candidate.name.trim().split(/\s+/)[0], ended: !!ended, completed: session.status === "Completed",
    seconds: ended && started ? Math.max(0, Math.round((ended.getTime() - started.getTime()) / 1000)) : null,
    deleteAfter: new Date((ended ?? new Date()).getTime() + retentionDays() * 86_400_000).toISOString().slice(0, 10),
    retentionDays: retentionDays(), rating: feedback?.rating ?? null, deletionRequested: !!feedback?.deletionRequestedAtUtc,
  };
}

// Both answers are optional and can be sent again. A deletion request keeps its first time.
export async function saveClosing(input: z.infer<typeof closingInput>, browserSecret: string | undefined) {
  const { session } = await requireCandidateAccess(input.token, browserSecret, input.sessionId);
  const { organisationId, id: sessionId } = session, where = { organisationId_sessionId: { organisationId, sessionId } };
  if (input.action === "rate") await database().closingFeedback.upsert({ where, create: { organisationId, sessionId, rating: input.rating }, update: { rating: input.rating } });
  else {
    await database().closingFeedback.upsert({ where, create: { organisationId, sessionId, deletionRequestedAtUtc: new Date() }, update: {} });
    await database().closingFeedback.updateMany({ where: { organisationId, sessionId, deletionRequestedAtUtc: null }, data: { deletionRequestedAtUtc: new Date() } });
  }
  return { saved: true };
}
