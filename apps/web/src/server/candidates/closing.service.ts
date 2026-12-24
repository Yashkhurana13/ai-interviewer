import { z } from "zod";
import { database } from "@/server/core/database";
import { retentionDays } from "@/server/jobs/config";
import { invitationToken } from "./candidate.contract";
import { requireCandidateAccess } from "./candidate-access.service";

export const closingInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("rate"), token: invitationToken, sessionId: z.uuid(), rating: z.int().min(1).max(5) }),
  z.strictObject({ action: z.literal("delete"), token: invitationToken, sessionId: z.uuid() }),
]);

// What the closing screen shows. The same browser that took the interview may read it until the invitation expires.
export async function readClosing(token: string, browserSecret: string | undefined) {
  const { invite, session } = await requireCandidateAccess(token, browserSecret);
  const { organisationId, id: sessionId } = session;
  const feedback = await database().closingFeedback.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  const ended = session.endedAtUtc, started = session.startedAtUtc;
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
