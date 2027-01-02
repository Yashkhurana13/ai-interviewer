import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { sessionCookie } from '../../e2e/api/session.ts';
import { ownerPassword } from '../../e2e/fixtures/app.mjs';
import { interviewFixture } from '../interviews/started-interview';
import { interviewPlan } from '../plans/fixture';
import { fakeRecorder } from '../recordings/fake-recorder';
import { finished, joined, personal } from './finished-interview';

// Contract (Done when 2 and 3): only an organisation admin can close a role or carry out a deletion.
// Closing needs a typed confirmation, ends every candidate's access at once, and leaves only anonymous
// records: the end status, times and scores stay; the name, email, resume, plan, transcript words,
// quotes, reasons and summary go. The role and its approved plan stay.
// Regression: a recruiter or a candidate deleting someone's data, a closed role that still shows what a
// candidate said, a role closed by a call without confirmation, or scores lost with the text.
// New; closest tests/scoring/access.test.ts proves who reads a scorecard and deletion.test.ts removes
// one candidate entirely. Neither closes a role. Real HTTP, Postgres, storage and LiveKit rooms; only
// the recorder (fake-recorder.ts) and the planner and scorer models are fakes.
test('Done when 2 and 3: only an admin closes a role or deletes a candidate, and a closed role keeps only anonymous records', async () => {
  const fixture = await interviewFixture(), recorder = await fakeRecorder(fixture.livekit.env.LIVEKIT_URL);
  try {
    await fixture.restart({ ...fixture.livekit.env, LIVEKIT_URL: recorder.url });
    const recruiter = '019b28c0-0000-7000-8000-000000000002';
    // There is no member-management API in this story, so the recruiter is seeded, as in tests/scoring/access.test.ts.
    await fixture.query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [recruiter, 'recruiter@staff.invalid']);
    await fixture.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [fixture.env.ORGANISATION_ID, recruiter]);
    await fixture.query(`INSERT INTO roles."RoleAssignment" ("organisationId","roleId","accountId","createdByAccountId","modifiedByAccountId") VALUES ($1,$2,$3,$3,$3)`, [fixture.env.ORGANISATION_ID, fixture.role, recruiter]);
    const as = (cookie?: string) => ({ ...fixture.owner(), ...(cookie === undefined ? {} : { Cookie: cookie }) });
    const post = (path: string, body: unknown, headers = fixture.owner()) => fetch(fixture.baseURL + path, { method: 'POST', headers, body: JSON.stringify(body) });
    const close = (body: unknown, headers = fixture.owner(), role = fixture.role) => post(`/api/v1/roles/${role}/close`, body, headers);
    const scorecard = async (who: { candidateId: string }) => fetch(`${fixture.baseURL}/api/v1/roles/${fixture.role}/candidates/${who.candidateId}/scorecard`, { headers: fixture.owner() });
    const roleStatus = async () => (await fixture.query('SELECT status FROM roles."Role" WHERE id=$1', [fixture.role]))[0].status;

    // One candidate has a finished, scored interview. Another has a link and has not started.
    const done = await finished(fixture);
    fixture.model.plan = interviewPlan;
    const waiting = await fixture.upload();
    assert.equal((await fixture.job('build_plan', await fixture.claim('build_plan'))).status, 200);
    // A third is in a live call.
    const talking = await joined(fixture);
    const resumeKey = (await fixture.session(done.sessionId)).resumeObjectKey;
    const before = (await (await scorecard(done)).json()).data;
    assert.deepEqual([before.candidate.name, before.state, before.recommendation, before.overallScore, before.summary], ['Meera Pillai', 'scored', 'Strong yes', 4, 'Clear on retries.']);
    const plans = async () => (await fixture.query('SELECT count(*)::int AS n FROM roles."RoleRubricVersion" WHERE "roleId"=$1 AND "approvedAtUtc" IS NOT NULL', [fixture.role]))[0].n;
    const approved = await plans();
    assert.ok(approved > 0);

    // A recruiter who can see the role, the candidate's own browser and a signed-out caller can neither
    // close the role nor delete a candidate, their own or another's. Nothing changes.
    const staff = sessionCookie(fixture.env.AUTH_SECRET, recruiter);
    for (const [cookie, status] of [[staff, 403], [done.cookie, 401], ['', 401]] as const) {
      assert.equal((await close({ confirm: 'close' }, as(cookie))).status, status);
      assert.equal((await post('/api/v1/admin/privacy/deletions', { candidateId: done.candidateId, confirm: 'delete' }, as(cookie))).status, status);
      assert.equal((await post('/api/v1/admin/privacy/deletions', { candidateId: waiting.candidateId, confirm: 'delete' }, as(cookie))).status, status);
      assert.equal((await fetch(fixture.baseURL + '/api/v1/admin/privacy/deletions', { headers: as(cookie) })).status, status);
    }
    // The owner without the confirmation word, from another site, or for a role that does not exist.
    for (const body of [{}, { confirm: 'yes' }, null]) {
      const refused = await close(body);
      assert.equal(refused.status, 400);
      assert.deepEqual((await refused.json()).error.details, { fieldErrors: [{ field: 'confirm', reason: 'Send the word close.' }] });
    }
    assert.equal((await close({ confirm: 'close' }, { ...fixture.owner(), Origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await close({ confirm: 'close' }, fixture.owner(), crypto.randomUUID())).status, 404);
    assert.notEqual(await roleStatus(), 'closed');
    assert.equal((await (await scorecard(done)).json()).data.candidate.name, 'Meera Pillai');
    assert.equal((await fixture.query(`SELECT count(*)::int AS n FROM jobs."Job" WHERE type='erase_candidate'`))[0].n, 0);

    // Confirmed: the role is closed and every candidate's access ends before any job has run.
    const closed = await close({ confirm: 'close' });
    assert.equal(closed.status, 200, await closed.clone().text());
    assert.deepEqual((await closed.json()).data, { roleId: fixture.role, status: 'closed', candidates: 3, anonymised: 0 });
    assert.equal(await roleStatus(), 'closed');
    assert.equal(await fixture.rooms(talking.sessionId), 0);
    assert.equal((await fixture.candidate(waiting, 'session', { action: 'join' })).status, 403);
    assert.equal((await fixture.candidate(done, 'closing', { action: 'rate', sessionId: done.sessionId, rating: 5 })).status, 403);
    assert.notEqual((await post(`/api/v1/roles/${fixture.role}/candidates/${done.candidateId}/invitations`, {})).status, 201);

    // One job per candidate removes the personal text.
    for (const _ of [done, waiting, talking]) assert.equal((await fixture.job('erase_candidate', await fixture.claim('erase_candidate'))).status, 200);
    const after = (await (await scorecard(done)).json()).data;
    // The call that was live is over for good: it reads as Stopped, not as still in progress, and its end push is refused.
    const cut = (await (await scorecard(talking)).json()).data;
    assert.deepEqual([cut.status, cut.state, cut.candidate.name], ['Stopped', 'no_transcript', 'Anonymous candidate']);
    assert.equal((await fixture.push(talking.sessionId, talking.agentToken, fixture.body(talking.sessionId))).status, 410);
    assert.equal(await fixture.result(talking.sessionId), undefined);
    // The numbers and the outcome stay.
    assert.deepEqual([after.candidate.name, after.state, after.status, after.recommendation, after.overallScore, after.seconds, after.summary],
      ['Anonymous candidate', 'scored', 'Completed', 'Strong yes', 4, 900, null]);
    assert.deepEqual(after.areaScores, before.areaScores);
    assert.deepEqual(after.competencies.map((item: Record<string, unknown>) => [item.name, item.score, item.reason, item.evidence]),
      before.competencies.map((item: Record<string, unknown>) => [item.name, item.score, '', []]));
    // No table that holds candidate data still has a word of it, and the resume file is gone.
    const tables = ['candidates."Candidate"', 'candidates."Invitation"', 'candidates."InterviewSession"', 'candidates."ClosingFeedback"', 'candidates."CandidateHistory"',
      'interviews."Interview"', 'interviews."InterviewResult"', 'interviews."Scorecard"', 'roles."InterviewPlan"', 'recordings."RecordingSegment"', 'recordings."Recording"', 'jobs."Job"'];
    for (const table of tables) assert.doesNotMatch(JSON.stringify(await fixture.query(`SELECT * FROM ${table}`), (_, value) => typeof value === 'bigint' ? String(value) : value), personal, table);
    await assert.rejects(fixture.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: resumeKey })));
    const kept = await fixture.result(done.sessionId);
    assert.deepEqual([kept.endStatus, kept.transcript, kept.topics], ['Completed', [], [
      { id: 'Go', status: 'done', crossUsed: 0 }, { id: 'Reliability', status: 'done', crossUsed: 0 },
    ]]);
    // The role and its approved plan are still there, and all three candidates are still listed, without names.
    assert.equal(await plans(), approved);
    const listed = (await (await fetch(`${fixture.baseURL}/api/v1/roles/${fixture.role}/candidates`, { headers: fixture.owner() })).json()).data.items;
    assert.deepEqual(listed.map((item: { name: string; email: string }) => [item.name, item.email]), Array(3).fill(['Anonymous candidate', 'removed@invalid']));

    // Closing again, here with the owner's documented command, changes nothing and reports that the work is done. A late end push is refused.
    const again = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/privacy.ts', 'close-role', fixture.role, '--confirm'], { input: ownerPassword, encoding: 'utf8',
      env: { PATH: process.env.PATH, APP_URL: fixture.baseURL, OWNER_EMAIL: fixture.env.OWNER_EMAIL } });
    assert.equal(again.status, 0, again.stderr);
    assert.deepEqual(JSON.parse(again.stdout), { roleId: fixture.role, status: 'closed', candidates: 3, anonymised: 3 });
    assert.equal((await fixture.push(done.sessionId, done.agentToken, done.end)).status, 410);
    assert.deepEqual((await fixture.result(done.sessionId)).transcript, []);
  } finally { await fixture.stop(); await recorder.close(); }
});
