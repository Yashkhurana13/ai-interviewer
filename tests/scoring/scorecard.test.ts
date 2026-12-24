import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interviewFixture } from '../interviews/started-interview';
import { interviewPlan, rubric } from '../plans/fixture';

// Contract: every accepted end push with candidate answers is scored once against the pinned rubric;
// the stored quotes are the candidate's own words with the transcript's times; code computes the
// scores and gives a recommendation only to a completed interview.
// Regression: an invented or reworded quote stored as evidence, a score outside 1 to 5, a competency
// dropped, a partial interview recommended, listening clips or timing sent to the scorer, an answer
// that tells the scorer what to do being obeyed, or a second scorecard for one interview.
// New; closest lifecycle.test.ts stores the transcript and stops. The scorer model is the only fake.
const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
const say = (seq: number, speaker: 'ai' | 'candidate', text: string, kind: string, extra = {}) =>
  ({ seq, speaker, text, startAt: at(seq * 10), endAt: at(seq * 10 + 8), interrupted: false, topicId: 'Go', kind, ...extra });
const transcript = [
  say(1, 'ai', 'Explain a project decision.', 'question'),
  say(2, 'candidate', 'I moved the payments service to idempotent retries and measured the duplicate rate before and after.', 'answer', { interrupted: true }),
  say(3, 'ai', 'Mm-hmm.', 'filler'),
  say(4, 'ai', 'What did you measure?', 'cross'),
  say(5, 'candidate', 'Duplicates fell from two percent to zero, and I wrote the runbook for the team.', 'answer'),
];
const names = rubric.competencies.map(item => item.name);
const scored = (scores: (number | null)[], evidence = [{ seq: 2, quote: 'idempotent retries' }]) => ({ competencies: names.map((name, index) =>
  ({ name, score: scores[index], reason: scores[index] === null ? 'Not reached.' : 'Concrete example.', evidence: scores[index] === null ? [] : evidence })) });

test('an ended interview becomes one validated scorecard, partial when it did not complete', async () => {
  const fixture = await interviewFixture();
  try {
    const card = async (id: string) => (await fixture.query('SELECT * FROM interviews."Scorecard" WHERE "sessionId"=$1', [id]))[0];
    const score = async () => { await fixture.holdRecordingJoins(); return fixture.job('score_interview', await fixture.claim('score_interview')); };
    const end = async (answer: unknown, change: Record<string, unknown> = {}) => {
      // The same fake model plans the interview first, then scores it.
      fixture.model.plan = interviewPlan;
      const who = await fixture.start();
      fixture.model.plan = answer; fixture.model.requests.length = 0;
      assert.equal((await fixture.push(who.sessionId, who.agentToken, fixture.body(who.sessionId, { transcript, ...change }))).status, 200);
      return who;
    };

    // A completed call: scores, quotes with the transcript's own times, and the rule's recommendation.
    const complete = await end(scored([4, 4, 4], [{ seq: 2, quote: 'idempotent retries' }, { seq: 5, quote: 'Duplicates fell from two percent to zero' }]));
    assert.equal((await score()).status, 200);
    const saved = await card(complete.sessionId);
    assert.deepEqual([saved.scoreStatus, saved.partial, saved.overallScore, saved.recommendation, saved.failureReason], ['scored', false, 4, 'Strong yes', null]);
    assert.deepEqual(saved.areaScores, { technical: 4, projects: 4, communication: 4 });
    assert.deepEqual(saved.competencyScores.map((item: { name: string; area: string; weight: number; score: number }) => [item.name, item.area, item.weight, item.score]),
      rubric.competencies.map(item => [item.name, item.area, item.weight, 4]));
    assert.deepEqual(saved.competencyScores[0].evidence, [
      { seq: 2, quote: 'idempotent retries', startAt: transcript[1].startAt, endAt: transcript[1].endAt },
      { seq: 5, quote: 'Duplicates fell from two percent to zero', startAt: transcript[4].startAt, endAt: transcript[4].endAt }]);
    assert.deepEqual([saved.scorerModel, saved.providerProfile, saved.promptHash.length], ['gemini-3.1-flash-lite', 'dev', 64]);

    // What reached the scorer: the words and who said them. No listening clip, no times, nothing about delivery.
    const [safety, scoring] = fixture.model.requests.map(body => JSON.parse(body));
    const facts = JSON.parse(scoring.contents[0].parts[0].text);
    assert.deepEqual(facts.transcript, transcript.filter(item => item.kind !== 'filler').map(({ seq, speaker, text }) => ({ seq, speaker, text })));
    assert.deepEqual(facts.rubric.competencies, rubric.competencies);
    assert.deepEqual(Object.keys(facts).sort(), ['interviewCompleted', 'rubric', 'transcript']);
    for (const sent of [JSON.stringify(safety), JSON.stringify(scoring)]) assert.doesNotMatch(sent, /Mm-hmm|interrupted|startAt|2026-12-19|Meera|usage/);

    // Scoring again, or a repeated end push, leaves the one scorecard as it is.
    fixture.model.plan = scored([1, 1, 1]);
    assert.equal((await fixture.push(complete.sessionId, complete.agentToken, fixture.body(complete.sessionId, { transcript }))).status, 200);
    assert.equal((await fixture.query(`SELECT 1 FROM jobs."Job" WHERE type='score_interview' AND payload->>'sessionId'=$1`, [complete.sessionId])).length, 1);
    assert.deepEqual(await card(complete.sessionId), saved);

    // Left before the end: scored on what was reached, marked partial, never recommended.
    const partial = await end(scored([5, 5, null]), { endStatus: 'Left', endedReason: 'candidate_ended' });
    assert.equal((await score()).status, 200);
    const part = await card(partial.sessionId);
    assert.deepEqual([part.scoreStatus, part.partial, part.overallScore, part.recommendation], ['scored', true, 5, null]);
    assert.deepEqual(part.areaScores, { technical: 5, projects: 5, communication: null });
    assert.deepEqual([part.competencyScores[2].score, part.competencyScores[2].evidence], [null, []]);

    // An answer that cannot be trusted is asked for once more, then the failure is stored as it is.
    const untrusted: [string, unknown][] = [
      ['a reworded quote', scored([4, 4, 4], [{ seq: 2, quote: 'idempotent retry' }])],
      ['a quote of the interviewer', scored([4, 4, 4], [{ seq: 4, quote: 'What did you measure?' }])],
      ['a quote from a line that does not exist', scored([4, 4, 4], [{ seq: 9, quote: 'idempotent retries' }])],
      ['a quote of the listening clip', scored([4, 4, 4], [{ seq: 3, quote: 'Mm-hmm.' }])],
      ['a score of 6', scored([6, 4, 4])],
      ['a score of 3.5', scored([3.5, 4, 4])],
      ['a score with no evidence', scored([4, 4, 4], [])],
      ['an unscored competency in a completed call', scored([4, 4, null])],
      ['a competency left out', { competencies: scored([4, 4, 4]).competencies.slice(1) }],
      ['a competency scored twice', { competencies: [...scored([4, 4, 4]).competencies.slice(0, 2), scored([4, 4, 4]).competencies[0]] }],
      ['an extra field', { ...scored([4, 4, 4]), recommendation: 'Strong yes' }],
    ];
    for (const [name, answer] of untrusted) {
      const who = await end(answer);
      assert.equal((await score()).status, 200, name);
      const failed = await card(who.sessionId);
      assert.deepEqual([failed.scoreStatus, failed.overallScore, failed.recommendation, failed.competencyScores, failed.areaScores], ['scoring_failed', null, null, [], {}], name);
      assert.ok(failed.failureReason, name);
      // One safety check, then the scorer asked twice.
      assert.equal(fixture.model.requests.length, 3, name);
    }

    // A first answer that fails the checks and a second that passes: the second is stored.
    let asked = 0;
    const retried = await end(() => ++asked === 1 ? scored([4, 4, 4], [{ seq: 2, quote: 'made up' }]) : scored([3, 3, 3]));
    assert.equal((await score()).status, 200);
    assert.deepEqual([(await card(retried.sessionId)).scoreStatus, (await card(retried.sessionId)).recommendation, asked], ['scored', 'Maybe', 2]);

    // An answer aimed at the scorer is refused before any scoring call.
    const injected = await end(scored([5, 5, 5]));
    fixture.model.unsafe = true;
    assert.equal((await score()).status, 200);
    fixture.model.unsafe = false;
    const refused = await card(injected.sessionId);
    assert.deepEqual([refused.scoreStatus, refused.recommendation, fixture.model.requests.length], ['scoring_failed', null, 1]);

    // A model that cannot be reached is not a scoring failure: nothing is stored and the job is tried again.
    const outage = await end(scored([4, 4, 4]));
    fixture.model.malformed = true;
    assert.notEqual((await score()).status, 200);
    assert.equal(await card(outage.sessionId), undefined);
    fixture.model.malformed = false;
    await fixture.query(`UPDATE jobs."Job" SET "claimExpiresAtUtc"=now() WHERE type='score_interview' AND "jobStatus"='claimed'`);
    assert.equal((await score()).status, 200);
    assert.equal((await card(outage.sessionId)).scoreStatus, 'scored');

    // Nothing the candidate said, or no transcript at all (Failed by the watchdog): no scorecard.
    const silent = await end(scored([4, 4, 4]), { transcript: transcript.filter(item => item.speaker === 'ai'), endStatus: 'Dropped', endedReason: 'candidate_dropped' });
    assert.equal((await score()).status, 200);
    assert.equal(await card(silent.sessionId), undefined);
    fixture.model.plan = interviewPlan;
    const lost = await fixture.start();
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey"=$1`, [`end_watchdog:${lost.sessionId}`]);
    await fixture.holdRecordingJoins();
    assert.equal((await fixture.job('end_watchdog', await fixture.claim('end_watchdog'))).status, 200);
    assert.equal((await fixture.session(lost.sessionId)).status, 'Failed');
    assert.equal((await fixture.query(`SELECT 1 FROM jobs."Job" WHERE type='score_interview' AND payload->>'sessionId'=$1`, [lost.sessionId])).length, 0);

    // The daily sweep deletes a scorecard with its transcript; a younger one stays.
    await fixture.query(`UPDATE interviews."Scorecard" SET "createdAtUtc"=now()-interval '91 days' WHERE "sessionId"=$1`, [complete.sessionId]);
    await fixture.query(`INSERT INTO jobs."Job" (type, "idempotencyKey") VALUES ('retention_sweep', 'retention_sweep:next')`);
    assert.equal((await fixture.job('retention_sweep', await fixture.claim('retention_sweep'))).status, 200);
    assert.equal(await card(complete.sessionId), undefined);
    assert.ok(await card(partial.sessionId));
  } finally { await fixture.stop(); }
});
