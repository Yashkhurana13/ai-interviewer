import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionCookie } from '../../e2e/api/session.ts';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';
import { rubric } from './fixture.ts';

// Contract: HTTP approval validates the saved plan and preserves versions across restart.
// Regression: an in-place edit changes an approved snapshot, stale tabs overwrite edits,
// or writes skip membership/assignment checks. New; closest tests/roles/access.test.ts
// covers role access, not plan writes. Real database and HTTP; no production seam.
test('Approval survives restart, rejects unauthorized or invalid writes and preserves prior versions', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    const recruiter = '019b28c0-0000-7000-8000-000000000002';
    const foreign = '019b28c0-0000-7000-8000-000000000003';
    const foreignOrg = '019b28c0-0000-7000-8000-000000000004';
    await fixture.database.query('INSERT INTO core."Organisation" (id,name) VALUES ($1,\'Other\')', [foreignOrg]);
    for (const [id, org] of [[recruiter, fixture.env.ORGANISATION_ID], [foreign, foreignOrg]]) {
      await fixture.database.query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [id, id + '@example.test']);
      await fixture.database.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [org, id]);
    }
    // Initial base seed only: drafting is independently covered by draft-plan.spec.ts.
    const role = (await fixture.database.query('INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId") VALUES ($1,\'Backend Engineer\',\'Build services\',\'SDE 2\',900,$2,$2) RETURNING id', [fixture.env.ORGANISATION_ID, owner])).rows[0].id;
    await fixture.database.query('INSERT INTO roles."RoleRubricVersion" ("organisationId","roleId",plan,"providerProfile","plannerModel","promptHash","createdByAccountId","modifiedByAccountId") VALUES ($1,$2,$3,\'dev\',\'test-model\',\'test-prompt\',$4,$4)', [fixture.env.ORGANISATION_ID, role, rubric, owner]);
    const cookie = sessionCookie(fixture.env.AUTH_SECRET, owner);
    app = await startApp(fixture.env);
    const request = (method: string, body?: unknown, token: string | undefined = cookie, query = '', origin?: string) => {
      const approval = method === 'PUT' && typeof body === 'object' && body !== null && 'action' in body && body.action === 'approve';
      return fetch(app!.baseURL + `/api/v1/roles/${role}/plans` + (approval ? '/approve' : '') + query, {
        method: approval ? 'POST' : method, headers: { ...(token ? { Cookie: token } : {}), Origin: origin ?? app!.baseURL, 'Content-Type': 'application/json', ...(approval ? { 'Idempotency-Key': crypto.randomUUID() } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    };
    const save = { action: 'save', version: 1, plan: rubric };
    const approve = { action: 'approve', version: 1 };
    for (const body of [save, approve]) {
      for (const [token, status] of [['', 401], [cookie + 'forged', 401], [sessionCookie(fixture.env.AUTH_SECRET, owner, 1), 401], [sessionCookie(fixture.env.AUTH_SECRET, foreign), 403], [sessionCookie(fixture.env.AUTH_SECRET, recruiter), 404]] as const) {
        assert.equal((await request('PUT', body, token)).status, status);
      }
      assert.equal((await request('PUT', body, cookie, '', 'https://other.example')).status, 403);
    }
    const invalid = [
      { ...rubric, competencies: rubric.competencies.map((item, i) => ({ ...item, weight: i === 0 ? 61 : item.weight })) },
      { ...rubric, sectionMinutes: { ...rubric.sectionMinutes, close: 1 } },
      { ...rubric, competencies: rubric.competencies.map((item, i) => i === 0 ? { ...item, anchors: { ...item.anchors, '3': ' ' } } : item) },
      { ...rubric, competencies: rubric.competencies.map(item => ({ ...item, area: 'technical' })) },
      { ...rubric, competencies: rubric.competencies.map(item => ({ ...item, name: 'Same' })) },
    ];
    for (const plan of invalid) {
      const result = await request('PUT', { ...save, plan });
      assert.equal(result.status, 400, await result.clone().text());
      assert.ok(Object.keys((await result.json()).error.details).length);
    }
    assert.equal((await request('PUT', { ...approve, approvedByAccountId: owner })).status, 400);
    const approved = await request('PUT', approve);
    assert.equal(approved.status, 200, await approved.clone().text());
    const snapshot = (await approved.json()).data;
    assert.equal(snapshot.approved, true);
    assert.ok(snapshot.approvedAtUtc);
    assert.equal((await request('PUT', approve)).status, 200); // Same approval is safe to retry.
    const changed = structuredClone(rubric); changed.topicAreas = ['Go', 'Testing'];
    const saved = await request('PUT', { ...save, plan: changed });
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal((await saved.json()).data.version, 2);
    assert.equal((await request('PUT', save)).status, 409);
    assert.equal((await request('PUT', approve)).status, 409);
    assert.equal((await request('GET', undefined, cookie, '?version=invalid')).status, 400);
    assert.equal((await request('GET', undefined, cookie, '?version=999')).status, 404);
    await app.stop(); app = await startApp(fixture.env);
    const original = (await (await request('GET', undefined, cookie, '?version=1')).json()).data;
    assert.deepEqual(original, snapshot);
    const latest = (await (await request('GET')).json()).data;
    assert.equal(latest.approved, false); assert.deepEqual(latest.topicAreas, changed.topicAreas);
    assert.equal((await request('PUT', { action: 'approve', version: 2 })).status, 200);
    assert.deepEqual((await (await request('GET', undefined, cookie, '?version=1')).json()).data, snapshot);
    await fixture.database.query('UPDATE core."AccountOrganisation" SET "deletedAtUtc"=now() WHERE "accountId"=$1', [owner]);
    assert.equal((await request('PUT', { action: 'approve', version: 2 })).status, 403);
    assert.equal((await request('GET')).status, 403);
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await app?.stop(); await fixture.dispose(); }
});
