import { z } from "zod";
import { database } from "@/server/core/database";
import { candidateAttempts } from "@/server/candidates/candidates.service";
import { readInterviewResult } from "@/server/interviews/result.service";
import { jobGaveUp, jobsGaveUp } from "@/server/jobs/service";
import { readApprovedRubric } from "@/server/plans/interview-plan.service";
import type { readRole } from "@/server/roles/service";

type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;
const stored = z.array(z.object({ name: z.string(), area: z.enum(["technical", "projects", "communication"]), weight: z.number(), score: z.number().nullable(),
  reason: z.string(), evidence: z.array(z.object({ seq: z.number(), quote: z.string(), startAt: z.string() })) }));
const areas = z.record(z.string(), z.number().nullable());
// The queue key of an interview's scoring job (queueScoring makes the same key).
const scoreJobKey = (sessionId: string) => `score_interview:${sessionId}`;

// What the owner reads about one interview attempt. `state` says which of these the screen shows:
// waiting (the interview has not ended), no_transcript (nothing was said that could be scored),
// pending (the scoring job has not finished), failed (the scorer's answer failed the checks),
// unavailable (the scoring job used every attempt without an answer) or scored.
export async function readScorecard(role: Role, candidateId: string, attempt?: number) {
  const candidate = await candidateAttempts(role, candidateId);
  if (!candidate) return null;
  const attempts = candidate.sessions.length, number = attempt ?? attempts, session = candidate.sessions[number - 1];
  const head = { candidate: { id: candidate.id, name: candidate.name }, attempts, attempt: number };
  if (!session) return attempts === 0 && attempt === undefined ? { ...head, attempt: 0, status: "Not started", state: "waiting" as const } : null;
  const client = database(), where = { organisationId_sessionId: { organisationId: role.organisationId, sessionId: session.id } };
  const [result, card] = await Promise.all([readInterviewResult(role.organisationId, session.id, client), client.scorecard.findUnique({ where })]);
  const startedAtUtc = result?.startedAtUtc ?? session.startedAtUtc, endedAtUtc = result?.endedAtUtc ?? session.endedAtUtc;
  const rubric = await readApprovedRubric(role.organisationId, role.id, session.rubricVersionId, role.durationSeconds, client);
  const base = { ...head, status: session.status, planVersion: rubric?.version ?? null, startedAtUtc, plannedSeconds: role.durationSeconds,
    seconds: startedAtUtc && endedAtUtc ? Math.max(0, Math.round((endedAtUtc.getTime() - startedAtUtc.getTime()) / 1000)) : null };
  if (["Not started", "In progress"].includes(session.status)) return { ...base, state: "waiting" as const };
  // A closed role keeps its scores after the words are removed, so a saved scorecard is shown without them.
  if (!result || (!card && !result.transcript.some(line => line.speaker === "candidate" && line.kind !== "filler"))) return { ...base, state: "no_transcript" as const };
  if (!card) return { ...base, state: await jobGaveUp(scoreJobKey(session.id)) ? "unavailable" as const : "pending" as const };
  if (card.scoreStatus !== "scored") return { ...base, state: "failed" as const };
  // Seconds into the interview, for a line of the transcript.
  const at = (time: string) => Math.max(0, Math.round((new Date(time).getTime() - result.startedAtUtc.getTime()) / 1000));
  // The question a quoted answer replies to: the interviewer's last question before it.
  const asked = (seq: number) => {
    const question = result.transcript.findLast(line => line.speaker === "ai" && line.seq < seq && ["question", "cross"].includes(line.kind));
    return question ? { seconds: at(question.startAt), text: question.text } : null;
  };
  const competencies = stored.parse(card.competencyScores).map(item => ({ name: item.name, area: item.area, weight: item.weight, score: item.score, reason: item.reason,
    anchors: rubric?.rubric.competencies.find(known => known.name === item.name)?.anchors ?? null,
    evidence: item.evidence.map(quote => ({ seconds: at(quote.startAt), quote: quote.quote, asked: asked(quote.seq) })) }));
  return { ...base, state: "scored" as const, partial: card.partial, recommendation: card.recommendation, overallScore: card.overallScore,
    areaScores: areas.parse(card.areaScores), summary: card.summary, competencies,
    scored: { profile: card.providerProfile, model: card.scorerModel, prompt: card.promptHash.slice(0, 8), atUtc: card.createdAtUtc } };
}

// The numbers for the candidate list, by interview. An interview that is not scored yet has no entry; one
// whose scoring failed says so and has no numbers. No quotes, reasons or summary leave here.
export async function listScores(organisationId: string, sessionIds: string[]) {
  const cards = await database().scorecard.findMany({ where: { organisationId, sessionId: { in: sessionIds } },
    select: { sessionId: true, scoreStatus: true, areaScores: true, recommendation: true } });
  const scores = new Map(cards.map(card => [card.sessionId, card.scoreStatus === "scored"
    ? { areaScores: areas.parse(card.areaScores), result: card.recommendation ?? "No recommendation" } : { areaScores: {}, result: "Scoring failed" }]));
  const open = sessionIds.filter(id => !scores.has(id)), gaveUp = await jobsGaveUp(open.map(scoreJobKey));
  for (const id of open) if (gaveUp.has(scoreJobKey(id))) scores.set(id, { areaScores: {}, result: "Scoring could not run" });
  return scores;
}
