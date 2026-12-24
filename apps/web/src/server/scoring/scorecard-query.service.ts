import { z } from "zod";
import { database } from "@/server/core/database";
import { candidateAttempts } from "@/server/candidates/candidates.service";
import { readInterviewResult } from "@/server/interviews/result.service";
import { readApprovedRubric } from "@/server/plans/interview-plan.service";
import type { readRole } from "@/server/roles/service";

type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;
const stored = z.array(z.object({ name: z.string(), area: z.enum(["technical", "projects", "communication"]), weight: z.number(), score: z.number().nullable(),
  reason: z.string(), evidence: z.array(z.object({ seq: z.number(), quote: z.string(), startAt: z.string() })) }));
const areas = z.record(z.string(), z.number().nullable());

// What the owner reads about one interview attempt. `state` says which of these the screen shows:
// waiting (the interview has not ended), no_transcript (nothing was said that could be scored),
// pending (the scoring job has not finished), failed (the scorer's answer failed the checks) or scored.
export async function readScorecard(role: Role, candidateId: string, attempt?: number) {
  const candidate = await candidateAttempts(role, candidateId);
  if (!candidate) return null;
  const attempts = candidate.sessions.length, number = attempt ?? attempts, session = candidate.sessions[number - 1];
  const head = { candidate: { id: candidate.id, name: candidate.name }, attempts, attempt: number };
  if (!session) return attempts === 0 && attempt === undefined ? { ...head, attempt: 0, status: "Not started", state: "waiting" as const } : null;
  const client = database(), where = { organisationId_sessionId: { organisationId: role.organisationId, sessionId: session.id } };
  const [result, card] = await Promise.all([readInterviewResult(role.organisationId, session.id, client), client.scorecard.findUnique({ where })]);
  const startedAtUtc = result?.startedAtUtc ?? session.startedAtUtc, endedAtUtc = result?.endedAtUtc ?? session.endedAtUtc;
  const base = { ...head, status: session.status, startedAtUtc, plannedSeconds: role.durationSeconds,
    seconds: startedAtUtc && endedAtUtc ? Math.max(0, Math.round((endedAtUtc.getTime() - startedAtUtc.getTime()) / 1000)) : null };
  if (["Not started", "In progress"].includes(session.status)) return { ...base, state: "waiting" as const };
  if (!result || !result.transcript.some(line => line.speaker === "candidate" && line.kind !== "filler")) return { ...base, state: "no_transcript" as const };
  if (!card) return { ...base, state: "pending" as const };
  if (card.scoreStatus !== "scored") return { ...base, state: "failed" as const };
  const rubric = await readApprovedRubric(role.organisationId, role.id, session.rubricVersionId, role.durationSeconds, client);
  // Seconds into the interview, for a line of the transcript.
  const at = (time: string) => Math.max(0, Math.round((new Date(time).getTime() - result.startedAtUtc.getTime()) / 1000));
  const competencies = stored.parse(card.competencyScores).map(item => {
    const first = Math.min(...item.evidence.map(quote => quote.seq));
    // The question being answered: the interviewer's last question before the first quote.
    const asked = result.transcript.findLast(line => line.speaker === "ai" && line.seq < first && ["question", "cross"].includes(line.kind));
    return { name: item.name, area: item.area, weight: item.weight, score: item.score, reason: item.reason,
      anchors: rubric?.rubric.competencies.find(known => known.name === item.name)?.anchors ?? null,
      asked: asked ? { seconds: at(asked.startAt), text: asked.text } : null,
      evidence: item.evidence.map(quote => ({ seconds: at(quote.startAt), quote: quote.quote })) };
  });
  return { ...base, state: "scored" as const, partial: card.partial, recommendation: card.recommendation, overallScore: card.overallScore,
    areaScores: areas.parse(card.areaScores), summary: card.summary, competencies,
    scored: { profile: card.providerProfile, model: card.scorerModel, atUtc: card.createdAtUtc } };
}

// Area scores and the recommendation for the candidate list, by interview.
export async function listScoreSummaries(organisationId: string, sessionIds: string[]) {
  const cards = await database().scorecard.findMany({ where: { organisationId, sessionId: { in: sessionIds }, scoreStatus: "scored" },
    select: { sessionId: true, partial: true, areaScores: true, recommendation: true } });
  return new Map(cards.map(card => [card.sessionId, { partial: card.partial, areaScores: areas.parse(card.areaScores), recommendation: card.recommendation }]));
}
