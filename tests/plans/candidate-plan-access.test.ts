import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionCookie } from '../../e2e/api/session.ts';
import { planningFixture } from './planning-fixture';
import { interviewPlan, rubric } from './fixture';

// Contract (Scheduling, Done when 6): a member with access to the role reads the plan built for a booked
// candidate, and nobody can change it. Each unfinished state says what it is.
// Regression: a candidate, a signed-out caller, an unassigned recruiter or another role's address reads the
// questions; a later rubric edit changes a built plan; a plan is built without consent or twice; a planner
// that gave up is shown as still building.
// New; closest tests/plans/interview-plan.test.ts owns what a plan must contain, tests/scoring/access.test.ts
// owns scorecards. Real HTTP, Postgres and storage; the planner and the mail service are the only fakes.
test('Done when 6: the plan of a booked candidate is built once, read only by members of the role and changed by nobody', async () => {
  const f = await planningFixture(interviewPlan);
  try {
    const query = async (sql: string, values: unknown[] = []) => (await f.database.query(sql, values)).rows;
    const address = (candidate: string, role = f.role) => `${f.baseURL}/api/v1/roles/${role}/candidates/${candidate}/plan`;
    const read = (candidate: string, cookie = f.owner().Cookie, role = f.role) => fetch(address(candidate, role), { headers: { Cookie: cookie } });
    const plan = async (candidate: string) => { const response = await read(candidate); assert.equal(response.status, 200, await response.clone().text()); return (await response.json()).data; };

    // Part of the starting data: the app has no way to add an account yet. This one has no role of its own.
    const recruiter = '019b28c0-0000-7000-8000-000000000002';
    await query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [recruiter, 'recruiter@example.test']);
    await query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [f.env.ORGANISATION_ID, recruiter]);

    // Booked, then agreed, then uploaded. No consent: no upload and no planning job.
    const meera = await f.book('Meera');
    assert.equal((await meera.send()).status, 403);
    const planJobs = async () => (await query(`SELECT count(*)::int AS n FROM jobs."Job" WHERE type='build_plan'`))[0].n;
    assert.equal(await planJobs(), 0);
    const waiting = await plan(meera.candidateId);
    assert.deepEqual([waiting.state, waiting.booked.startAtUtc, waiting.rubricVersion], ['waiting', meera.start, 1]);
    assert.equal((await meera.agree()).status, 200);
    assert.equal((await meera.send()).status, 200); assert.equal((await meera.send()).status, 200);
    assert.equal(await planJobs(), 1);
    assert.equal((await plan(meera.candidateId)).state, 'building');
    const built = await f.claim('build_plan');
    assert.equal((await f.job('build_plan', built)).status, 200);

    const ready = await plan(meera.candidateId);
    // The runner sends the job again after a lost reply, or gets it again after its claim ran out. The planner
    // would answer differently now, but the saved plan stays the only one.
    f.model.plan = { ...interviewPlan, topics: interviewPlan.topics.map(topic => ({ ...topic, reason: 'Another reason.' })) };
    assert.equal((await f.job('build_plan', built)).status, 200);
    await query(`UPDATE jobs."Job" SET "jobStatus"='pending', "claimToken"=NULL, "claimExpiresAtUtc"=NULL, "dueAtUtc"=now() WHERE id=$1`, [built.id]);
    assert.equal((await f.job('build_plan', await f.claim('build_plan'))).status, 200);
    f.model.plan = interviewPlan;
    assert.deepEqual(await plan(meera.candidateId), ready);
    assert.equal((await query('SELECT count(*)::int AS n FROM roles."InterviewPlan" WHERE "sessionId"=$1', [meera.sessionId]))[0].n, 1);
    assert.deepEqual([ready.state, ready.topics, ready.reserveBank], ['ready', interviewPlan.topics, interviewPlan.reserveBank]);
    // It fits the booked time: the topics leave the introduction and the closing free.
    const booked = (new Date(ready.booked.endAtUtc).getTime() - new Date(ready.booked.startAtUtc).getTime()) / 1000;
    const topics = ready.topics.reduce((sum: number, topic: { budgetSeconds: number }) => sum + topic.budgetSeconds, 0);
    assert.ok(topics + (ready.introMinutes + ready.closingMinutes) * 60 <= booked);

    // Who may not read it, and that no request can change it.
    const created = await fetch(`${f.baseURL}/api/v1/roles`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ title: 'Another role', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' }) });
    assert.equal(created.status, 201, await created.clone().text());
    const other = (await created.json()).data as { id: string };
    assert.deepEqual([(await read(meera.candidateId, '')).status, (await read(meera.candidateId, meera.cookie)).status], [401, 401]);
    for (const response of [await read(meera.candidateId, sessionCookie(f.env.AUTH_SECRET, recruiter)), await read(meera.candidateId, undefined, other.id), await read(crypto.randomUUID()), await read('not-an-id')]) {
      assert.equal(response.status, 404); assert.ok(!(await response.text()).includes(interviewPlan.topics[0].openingQuestion));
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await fetch(address(meera.candidateId), { method, headers: f.owner(), body: '{}' })).status, 405, method);

    // The rubric changes and is approved again. The built plan stays, with the version it came from.
    const plans = `${f.baseURL}/api/v1/roles/${f.role}/plans`;
    const edited = await fetch(plans, { method: 'PUT', headers: f.owner(), body: JSON.stringify({ action: 'save', version: 1, plan: { ...rubric, topicAreas: ['Kafka'] } }) });
    assert.equal(edited.status, 200, await edited.clone().text());
    assert.equal((await fetch(`${plans}/approve`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ action: 'approve', version: 2 }) })).status, 200);
    assert.deepEqual(await plan(meera.candidateId), ready);

    // The planner never gives a usable answer. After its last try the screen no longer says "building".
    const arjun = await f.book('Arjun', 3);
    assert.equal((await arjun.agree()).status, 200); assert.equal((await arjun.send()).status, 200);
    f.model.malformed = true;
    for (let tries = 1; tries <= 5; tries++) {
      assert.equal((await plan(arjun.candidateId)).state, 'building');
      const claimed = await f.claim('build_plan');
      assert.equal((await f.job('build_plan', claimed)).status, 503); assert.equal((await f.job('fail', claimed)).status, 200);
      await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1 AND "jobStatus"='pending'`, [claimed.id]);
    }
    const failed = await plan(arjun.candidateId);
    assert.deepEqual([failed.state, failed.topics], ['failed', undefined]);

    // The plan's words are deleted with the resume when their time is up.
    await query(`UPDATE roles."InterviewPlan" SET "expiresAtUtc"=now() WHERE "sessionId"=$1`, [meera.sessionId]);
    const removed = await plan(meera.candidateId);
    assert.deepEqual([removed.state, removed.topics], ['removed', undefined]);
  } finally { await f.stop(); }
});
