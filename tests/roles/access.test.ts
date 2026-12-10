import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionCookie } from '../../e2e/api/session.ts';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';

// Contract: real role HTTP reads/writes enforce fresh membership, assignment and persistence.
// Regression: a missing scope exposes another role, or creation omits its assignment/record.
// New; closest tests/core/access.test.ts proves account access, not roles. No production seam.
// Initial base seed adds recruiters/other organisation; team/assignment administration is later work.
// Extend this owner-boundary test for filtered pagination, assignment removal and storage failure:
// omitted cursor filters can duplicate/skip rows; failed history must roll back the role;
// denied access and failed loading must show recovery actions. Existing assertions did not
// exercise those cases. Faults change the disposable database only; no production seam.
test('Roles persist across restart and list/write access follows organisation and assignment', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  const recruiter = '019b28c0-0000-7000-8000-000000000002';
  const foreign = '019b28c0-0000-7000-8000-000000000003';
  const foreignOrg = '019b28c0-0000-7000-8000-000000000004';
  try {
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    await fixture.database.query('INSERT INTO core."Organisation" (id,name) VALUES ($1,\'Other organisation\')', [foreignOrg]);
    for (const [id, organisationId] of [[recruiter, fixture.env.ORGANISATION_ID], [foreign, foreignOrg]]) {
      await fixture.database.query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [id, `${id}@example.test`]);
      await fixture.database.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [organisationId, id]);
    }
    const cookie = (id: string) => sessionCookie(fixture.env.AUTH_SECRET, id);
    const ownerCookie = await cookie(owner), recruiterCookie = await cookie(recruiter), foreignCookie = await cookie(foreign);
    app = await startApp(fixture.env);
    const request = (token?: string, method = 'GET', body?: unknown, query = '') => fetch(`${app!.baseURL}/api/v1/roles${query}`, {
      method, headers: { ...(token ? { cookie: token } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: app!.baseURL } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const input = { title: 'Platform Engineer', jobDescription: 'Build reliable TypeScript services.', seniority: 'SDE 2', location: 'Remote', durationSeconds: 900 };
    for (const method of ['GET', 'POST']) {
      assert.equal((await request(undefined, method, method === 'POST' ? input : undefined)).status, 401);
      assert.equal((await request(foreignCookie, method, method === 'POST' ? input : undefined)).status, 403);
    }
    for (const invalid of [{ ...input, title: ' ' }, { ...input, durationSeconds: 42 }, { ...input, seniority: 'CEO' }, { ...input, jobDescription: 'a'.repeat(10001) }, { ...input, organisationId: foreignOrg }]) {
      const response = await request(ownerCookie, 'POST', invalid);
      assert.equal(response.status, 400, await response.text());
    }
    assert.equal((await fetch(`${app.baseURL}/api/v1/roles`, { method: 'POST', headers: { cookie: ownerCookie, Origin: 'https://other.example', 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).status, 403);
    const response = await request(ownerCookie, 'POST', input);
    assert.equal(response.status, 201, await response.clone().text());
    const saved = (await response.json()).data;
    assert.equal(saved.jobDescription, input.jobDescription);
    const planRequest = (method: string, token?: string, origin = app!.baseURL, key?: string) =>
      fetch(app!.baseURL + "/api/v1/roles/" + saved.id + "/plans", {
        method, headers: { Origin: origin, ...(token ? { cookie: token } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
      });
    const expired = sessionCookie(fixture.env.AUTH_SECRET, owner, Math.floor(Date.now() / 1000) - 1);
    for (const method of ["GET", "HEAD", "POST"]) {
      assert.equal((await planRequest(method)).status, 401);
      assert.equal((await planRequest(method, ownerCookie + "forged")).status, 401);
      assert.equal((await planRequest(method, expired)).status, 401);
      assert.equal((await planRequest(method, foreignCookie, app.baseURL, "initial")).status, 403);
      assert.equal((await planRequest(method, recruiterCookie, app.baseURL, "initial")).status, 404);
    }
    assert.equal((await planRequest("HEAD", ownerCookie)).status, 200);
    assert.equal((await planRequest("POST", ownerCookie)).status, 400);
    assert.equal((await planRequest("POST", ownerCookie, "https://other.example", "initial")).status, 403);
    assert.equal((await fixture.database.query('SELECT id FROM roles."RoleRubricVersion"')).rowCount, 0);
    const list = async (token: string) => (await (await request(token)).json()).data.items;
    assert.deepEqual((await list(ownerCookie)).map((item: { id: string }) => item.id), [saved.id]);
    assert.deepEqual(await list(recruiterCookie), []);
    assert.equal((await request(recruiterCookie, 'GET', undefined, `?id=${saved.id}`)).status, 404);
    const own = await request(recruiterCookie, 'POST', { ...input, title: 'Recruiter role', durationSeconds: 2700 });
    assert.equal(own.status, 201);
    const assigned = (await own.json()).data;
    assert.deepEqual((await list(recruiterCookie)).map((item: { id: string }) => item.id), [assigned.id]);
    assert.equal((await request(recruiterCookie, 'GET', undefined, `?id=${assigned.id}`)).status, 200);
    assert.equal((await list(ownerCookie)).length, 2);
    const history = await fixture.database.query('SELECT snapshot FROM roles."RoleHistory" WHERE "roleId"=$1', [saved.id]);
    assert.equal(history.rows.length, 1);
    assert.equal(history.rows[0].snapshot.jobDescription, input.jobDescription);
    for (let index = 0; index < 26; index++) {
      assert.equal((await request(ownerCookie, 'POST', { ...input, title: `Paging role ${index}` })).status, 201);
    }
    const first = (await (await request(ownerCookie, 'GET', undefined, '?q=Paging&status=draft')).json()).data;
    assert.equal(first.items.length, 25); assert.equal(first.total, 26); assert.equal(first.hasNext, true);
    const cursor = (item: { id: string; updatedAtUtc: string }, direction: string) => `?${new URLSearchParams({ q: 'Paging', status: 'draft', cursorId: item.id, cursorTime: item.updatedAtUtc, direction })}`;
    const next = (await (await request(ownerCookie, 'GET', undefined, cursor(first.items.at(-1), 'next'))).json()).data;
    assert.equal(next.items.length, 1); assert.equal(next.hasNext, false);
    assert.equal(new Set([...first.items, ...next.items].map(item => item.id)).size, 26);
    const previous = (await (await request(ownerCookie, 'GET', undefined, cursor(next.items[0], 'previous'))).json()).data;
    assert.deepEqual(previous.items.map((item: { id: string }) => item.id), first.items.map((item: { id: string }) => item.id));
    assert.equal((await (await request(ownerCookie, 'GET', undefined, '?status=open')).json()).data.items.length, 0);
    assert.equal((await request(ownerCookie, 'GET', undefined, '?cursorId=' + saved.id)).status, 400);
    // Force a real storage failure, then restore it before checking the rollback and page recovery.
    await fixture.database.query('ALTER TABLE roles."RoleHistory" RENAME TO "RoleHistory_unavailable"');
    try { assert.equal((await request(ownerCookie, 'POST', { ...input, title: 'Failed save' })).status, 503); }
    finally { await fixture.database.query('ALTER TABLE roles."RoleHistory_unavailable" RENAME TO "RoleHistory"'); }
    assert.equal((await (await request(ownerCookie, 'GET', undefined, '?q=Failed%20save')).json()).data.items.length, 0);
    await fixture.database.query('ALTER TABLE roles."Role" RENAME TO "Role_unavailable"');
    try {
      const failedPage = await fetch(`${app.baseURL}/roles`, { headers: { cookie: ownerCookie } });
      assert.match(await failedPage.text(), /We could not load your roles\. Try again shortly\./);
    } finally { await fixture.database.query('ALTER TABLE roles."Role_unavailable" RENAME TO "Role"'); }
    await app.stop(); app = await startApp(fixture.env);
    const reloaded = await request(ownerCookie, 'GET', undefined, `?id=${saved.id}`);
    assert.equal(reloaded.status, 200);
    assert.equal((await reloaded.json()).data.jobDescription, input.jobDescription);
    await fixture.database.query('UPDATE roles."RoleAssignment" SET "deletedAtUtc"=now() WHERE "roleId"=$1', [assigned.id]);
    assert.deepEqual(await list(recruiterCookie), []);
    assert.equal((await request(recruiterCookie, 'GET', undefined, `?id=${assigned.id}`)).status, 404);
    await fixture.database.query('UPDATE core."AccountOrganisation" SET "deletedAtUtc"=now() WHERE "accountId"=$1', [recruiter]);
    assert.equal((await request(recruiterCookie)).status, 403);
    assert.equal((await request(recruiterCookie, 'POST', input)).status, 403);
    for (const path of ['/roles', '/roles/new']) {
      const denied = await fetch(`${app.baseURL}${path}`, { headers: { cookie: recruiterCookie } });
      const html = await denied.text();
      assert.match(html, /Access unavailable/); assert.match(html, /Return to sign-in/);
      assert.doesNotMatch(html, /Platform Engineer/);
    }
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await app?.stop(); await fixture.dispose(); }
});
