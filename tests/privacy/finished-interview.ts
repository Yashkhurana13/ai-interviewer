import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import type { interviewFixture } from '../interviews/started-interview';
import { interviewPlan, rubric } from '../plans/fixture';

type Fixture = Awaited<ReturnType<typeof interviewFixture>>;
const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
const say = (seq: number, speaker: 'ai' | 'candidate', text: string, kind: string, topicId = 'Go') =>
  ({ seq, speaker, text, startAt: at(seq * 30), endAt: at(seq * 30 + 20), interrupted: false, topicId, kind });
const transcript = [say(1, 'ai', 'Explain a project decision.', 'question'), say(2, 'candidate', 'I moved the payments service to idempotent retries.', 'answer'),
  say(3, 'ai', 'What did you measure?', 'question', 'Reliability'), say(4, 'candidate', 'Duplicates fell from two percent to zero.', 'answer', 'Reliability')];
const scores = { summary: 'Clear on retries.', competencies: rubric.competencies.map((item, index) =>
  ({ name: item.name, score: 4, reason: 'Concrete example.', evidence: [{ seq: index ? 4 : 2, quote: index ? 'Duplicates fell' : 'idempotent retries' }] })) };
// Words that exist only in a candidate's own data: the name, the email domain, the answers and what the scorer wrote about them.
export const personal = /Meera|example\.test|idempotent|payments|Duplicates|two percent|Clear on retries|Concrete example|Explain a project/;

// A candidate who has joined a call. Pass a candidate to give that person a new attempt.
export async function joined(fixture: Fixture, existing?: string) {
  fixture.model.plan = interviewPlan;
  const who = existing ? await fixture.upload(undefined, existing) : await fixture.upload();
  await fixture.holdRecordingJoins();
  assert.equal((await fixture.job('build_plan', await fixture.claim('build_plan'))).status, 200);
  assert.equal((await fixture.candidate(who, 'session', { action: 'join' })).status, 200);
  const [sent] = (await fixture.livekit.dispatches.listDispatch(`int-${who.sessionId}`)).filter(item => item.agentName === 'interviewer');
  return { ...who, agentToken: JSON.parse(sent.metadata).agentToken as string };
}

// An interview that ended with a transcript and was scored, through the calls the interviewer and the job runner make.
export async function finished(fixture: Fixture, existing?: string) {
  const who = await joined(fixture, existing);
  // Both planned topics have answers, so every competency can keep its score.
  const topics = [
    { id: 'Go', status: 'done', crossUsed: 0, summary: { covered: ['retries'], claims: ['moved the payments service'], weakAnswers: [], openThreads: [] } },
    { id: 'Reliability', status: 'done', crossUsed: 0, summary: { covered: ['measurement'], claims: ['Duplicates fell from two percent to zero.'], weakAnswers: [], openThreads: [] } },
  ];
  const end = fixture.body(who.sessionId, { transcript, topics, startedAt: at(0), endedAt: at(900) });
  assert.equal((await fixture.push(who.sessionId, who.agentToken, end)).status, 200);
  fixture.model.plan = scores;
  await fixture.holdRecordingJoins();
  assert.equal((await fixture.job('score_interview', await fixture.claim('score_interview'))).status, 200);
  return { ...who, end };
}

// A report as LiveKit sends it: signed with a token that carries the hash of the body.
export async function roomReport(fixture: Fixture, event: Record<string, unknown>) {
  const body = JSON.stringify({ id: `EV_${randomUUID()}`, createdAt: String(Math.floor(Date.now() / 1000)), ...event });
  const token = new AccessToken(fixture.livekit.key, fixture.livekit.secret); token.sha256 = createHash('sha256').update(body).digest('base64');
  return fetch(fixture.baseURL + '/api/internal/livekit/webhook', { method: 'POST', body, headers: { 'Content-Type': 'application/webhook+json', Authorization: await token.toJwt() } });
}
