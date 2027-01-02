import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionCookie } from '../../e2e/api/session.ts';
import { interviewFixture } from '../interviews/started-interview';
import { interviewPlan, rubric } from '../plans/fixture';

// Contract: only a signed-in member with access to the role reads a candidate's scorecard, at that
// role's own address; the answer carries the stored scores with quotes, times and the question asked.
// Regression: a candidate's own link, another organisation's account, an unassigned recruiter or
// another role's address reading scores and quotes; an earlier attempt lost after a new one.
// New; closest tests/roles/access.test.ts proves role reads, not results. The scorer model is the only fake.
const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
const say = (seq: number, speaker: 'ai' | 'candidate', text: string, kind: string, topicId = 'Go') =>
  ({ seq, speaker, text, startAt: at(seq * 30), endAt: at(seq * 30 + 20), interrupted: false, topicId, kind });
const transcript = [say(1, 'ai', 'Explain a project decision.', 'question'), say(2, 'candidate', 'I moved the payments service to idempotent retries.', 'answer'),
  say(3, 'ai', 'What did you measure?', 'question', 'Reliability'), say(4, 'candidate', 'Duplicates fell from two percent to zero.', 'answer', 'Reliability')];
const answer = { summary: 'Clear on retries.', competencies: rubric.competencies.map((item, index) =>
  ({ name: item.name, score: 4, reason: 'Concrete example.', evidence: [{ seq: index ? 4 : 2, quote: index ? 'Duplicates fell' : 'idempotent retries' }] })) };

test('a scorecard is read only by a member with access to its role', async () => {
  const fixture = await interviewFixture();
  try {
    const recruiter = '019b28c0-0000-7000-8000-000000000002', foreign = '019b28c0-0000-7000-8000-000000000003', foreignOrg = '019b28c0-0000-7000-8000-000000000004';
    await fixture.query('INSERT INTO core."Organisation" (id,name) VALUES ($1,\'Other organisation\')', [foreignOrg]);
    for (const [id, organisationId] of [[recruiter, fixture.env.ORGANISATION_ID], [foreign, foreignOrg]]) {
      await fixture.query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [id, `${id}@example.test`]);
      await fixture.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [organisationId, id]);
    }
    const end = async (existing?: string) => {
      fixture.model.plan = interviewPlan;
      const who = existing ? await fixture.upload(undefined, existing) : await fixture.upload();
      await fixture.holdRecordingJoins();
      assert.equal((await fixture.job('build_plan', await fixture.claim('build_plan'))).status, 200);
      assert.equal((await fixture.candidate(who, 'session', { action: 'join' })).status, 200);
      const [sent] = (await fixture.livekit.dispatches.listDispatch(`int-${who.sessionId}`)).filter(item => item.agentName === 'interviewer');
      // Both planned topics were asked, including the one that tests Project depth.
      const topics = ['Go', 'Reliability'].map(id => ({ id, status: 'done', crossUsed: 0, summary: { covered: [], claims: [], weakAnswers: [], openThreads: [] } }));
      assert.equal((await fixture.push(who.sessionId, JSON.parse(sent.metadata).agentToken, fixture.body(who.sessionId, { transcript, topics, startedAt: at(0), endedAt: at(900) }))).status, 200);
      return who;
    };
    const first = await end();
    fixture.model.plan = answer;
    await fixture.holdRecordingJoins();
    assert.equal((await fixture.job('score_interview', await fixture.claim('score_interview'))).status, 200);
    const address = (role: string, candidate: string, query = '') => `${fixture.baseURL}/api/v1/roles/${role}/candidates/${candidate}/scorecard${query}`;
    const read = (cookie?: string, url = address(fixture.role, first.candidateId)) => fetch(url, { headers: cookie ? { Cookie: cookie } : {} });
    const owner = fixture.owner().Cookie;

    // The owner reads the stored result: scores, quotes with their moment in the call, and the question asked.
    const response = await read(owner);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = (await response.json()).data;
    assert.deepEqual([data.state, data.status, data.attempt, data.attempts, data.partial, data.recommendation, data.overallScore, data.seconds, data.summary],
      ['scored', 'Completed', 1, 1, false, 'Strong yes', 4, 900, 'Clear on retries.']);
    assert.deepEqual(data.areaScores, { technical: 4, projects: 4, communication: 4 });
    assert.deepEqual(data.competencies.map((item: { name: string }) => item.name), rubric.competencies.map(item => item.name));
    // Each quote carries the question it answers.
    assert.deepEqual([data.competencies[0].evidence, data.competencies[0].anchors],
      [[{ seconds: 60, quote: 'idempotent retries', asked: { seconds: 30, text: 'Explain a project decision.' } }], rubric.competencies[0].anchors]);
    assert.deepEqual(data.competencies[1].evidence, [{ seconds: 120, quote: 'Duplicates fell', asked: { seconds: 90, text: 'What did you measure?' } }]);
    assert.deepEqual([data.planVersion, data.scored.profile, data.scored.prompt.length], [1, 'dev', 8]);
    // Only the quoted words leave the transcript.
    assert.doesNotMatch(JSON.stringify(data), /two percent|payments service|resumeText/);

    // No one else does: no session, the candidate's own cookie, a forged or expired session, another
    // organisation's account, a recruiter not assigned to the role.
    assert.equal((await read()).status, 401);
    assert.equal((await read(first.cookie)).status, 401);
    assert.equal((await read(owner + 'forged')).status, 401);
    assert.equal((await read(sessionCookie(fixture.env.AUTH_SECRET, (await fixture.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL]))[0].id, Math.floor(Date.now() / 1000) - 1))).status, 401);
    const outsider = await read(sessionCookie(fixture.env.AUTH_SECRET, foreign));
    assert.equal(outsider.status, 403);
    const unassigned = await read(sessionCookie(fixture.env.AUTH_SECRET, recruiter));
    assert.equal(unassigned.status, 404);
    for (const refused of [outsider, unassigned]) assert.doesNotMatch(await refused.text(), /idempotent|Meera|Strong yes/);

    // The candidate is reachable only through their own role, and only at a real attempt.
    const other = (await fixture.query(`INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId")
      SELECT "organisationId",'Other role','Other work','SDE 1',900,"createdByAccountId","modifiedByAccountId" FROM roles."Role" WHERE id=$1 RETURNING id`, [fixture.role]))[0].id;
    await fixture.query(`INSERT INTO roles."RoleAssignment" ("organisationId","roleId","accountId","createdByAccountId","modifiedByAccountId")
      SELECT "organisationId",$2,"accountId","createdByAccountId","modifiedByAccountId" FROM roles."RoleAssignment" WHERE "roleId"=$1`, [fixture.role, other]);
    for (const url of [address(other, first.candidateId), address(fixture.role, crypto.randomUUID()), address(crypto.randomUUID(), first.candidateId),
      address(fixture.role, 'not-an-id'), address(fixture.role, first.candidateId, '?attempt=2')]) {
      const refused = await read(owner, url);
      assert.equal(refused.status, 404, url);
      assert.doesNotMatch(await refused.text(), /idempotent|Meera/);
    }

    // A malformed attempt number is a field error, for a caller who may read the scorecard.
    for (const query of ['?attempt=0', '?attempt=x', '?attempt=1.5']) {
      const invalid = await read(owner, address(fixture.role, first.candidateId, query));
      assert.equal(invalid.status, 400, query);
      assert.deepEqual((await invalid.json()).error.details, { fieldErrors: [{ field: 'attempt', reason: 'Enter a whole number from 1.' }] });
    }
    assert.equal((await read(first.cookie, address(fixture.role, first.candidateId, '?attempt=x'))).status, 401);

    // A new attempt becomes the one shown; the earlier one stays readable at its number.
    const second = await end(first.candidateId);
    assert.equal(second.candidateId, first.candidateId);
    const latest = (await (await read(owner)).json()).data;
    assert.deepEqual([latest.attempt, latest.attempts, latest.state], [2, 2, 'pending']);
    const earlier = (await (await read(owner, address(fixture.role, first.candidateId, '?attempt=1'))).json()).data;
    assert.deepEqual([earlier.attempt, earlier.attempts, earlier.state, earlier.recommendation], [1, 2, 'scored', 'Strong yes']);
    const state = async (attempt: number) => (await (await read(owner, address(fixture.role, first.candidateId, `?attempt=${attempt}`))).json()).data.state;

    // The scoring service never answers: after the last try the job gives up, no scorecard is written,
    // and the read says so instead of "not finished".
    fixture.model.malformed = true;
    for (let tries = 0; tries < 5; tries++) {
      await fixture.holdRecordingJoins();
      assert.notEqual((await fixture.job('score_interview', await fixture.claim('score_interview'))).status, 200);
      assert.equal(await state(2), 'pending');
      await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now(), "claimExpiresAtUtc"=now() WHERE type='score_interview' AND "jobStatus" IN ('pending','claimed')`);
    }
    // The queue marks a job that has used every attempt on its next pass.
    assert.equal((await fixture.job('claim')).status, 200);
    assert.equal(await state(2), 'unavailable');
    fixture.model.malformed = false;
    assert.equal((await fixture.query('SELECT 1 FROM interviews."Scorecard" WHERE "sessionId"=$1', [second.sessionId])).length, 0);

    // The interviewer never reported the end: the watchdog marks the attempt Failed with no saved
    // result. That reads as no transcript, not as scoring still to come.
    fixture.model.plan = interviewPlan;
    const lost = await fixture.upload(undefined, first.candidateId);
    await fixture.holdRecordingJoins();
    assert.equal((await fixture.job('build_plan', await fixture.claim('build_plan'))).status, 200);
    assert.equal((await fixture.candidate(lost, 'session', { action: 'join' })).status, 200);
    assert.equal(await state(3), 'waiting');
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey"=$1`, [`end_watchdog:${lost.sessionId}`]);
    await fixture.holdRecordingJoins();
    assert.equal((await fixture.job('end_watchdog', await fixture.claim('end_watchdog'))).status, 200);
    const failed = (await (await read(owner)).json()).data;
    assert.deepEqual([failed.attempt, failed.status, failed.state], [3, 'Failed', 'no_transcript']);

    // The candidate never joined before the link ran out: Missed, and no transcript.
    const absent = await fixture.upload(undefined, first.candidateId);
    await fixture.query('UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval \'1 minute\' WHERE id=(SELECT "invitationId" FROM candidates."InterviewSession" WHERE id=$1)', [absent.sessionId]);
    await fixture.query(`DELETE FROM jobs."Job" WHERE type='no_show'`);
    await fixture.holdRecordingJoins();
    assert.equal((await fixture.job('no_show', await fixture.claim('no_show'))).status, 200);
    const missed = (await (await read(owner)).json()).data;
    assert.deepEqual([missed.attempt, missed.status, missed.state], [4, 'Missed', 'no_transcript']);
  } finally { await fixture.stop(); }
});
