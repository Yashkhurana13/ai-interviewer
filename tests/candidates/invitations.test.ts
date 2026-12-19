import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';
import { sessionCookie } from '../../e2e/api/session.ts';
import { rubric } from '../plans/fixture.ts';

// Contract: real HTTP/DB invitation issuance and admission enforce plan approval,
// tenant/assignment access, seven-day expiry, one browser and revocation; attempts survive restart.
// Lists filter the latest attempt and page without gaps; a later draft cannot issue new links.
// Regression: a token is accepted without its candidate, expiry, unused state or binding check.
// New; closest tests/plans/approval.test.ts owns plan writes, not invitation admission.
// HTTP is the owner boundary; only the initial role/plan/account seed bypasses it. No production seam.
test('Expiring invitations bind one browser, revoke unused links and preserve earlier attempts after restart', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    const org = fixture.env.ORGANISATION_ID;
    const role = (await fixture.database.query('INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId") VALUES ($1,\'Backend Engineer\',\'Build services\',\'SDE 2\',900,$2,$2) RETURNING id', [org, owner])).rows[0].id;
    await fixture.database.query('INSERT INTO roles."RoleRubricVersion" ("organisationId","roleId",plan,"providerProfile","plannerModel","promptHash","createdByAccountId","modifiedByAccountId") VALUES ($1,$2,$3,\'dev\',\'test-model\',\'test-prompt\',$4,$4)', [org, role, rubric, owner]);
    const recruiter = crypto.randomUUID(), foreign = crypto.randomUUID(), foreignOrg = crypto.randomUUID();
    await fixture.database.query('INSERT INTO core."Organisation" (id,name) VALUES ($1,\'Other\')', [foreignOrg]);
    for (const [id, organisation] of [[recruiter, org], [foreign, foreignOrg]]) {
      await fixture.database.query('INSERT INTO core."Account" (id,email) VALUES ($1,$2)', [id, id + '@example.com']);
      await fixture.database.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$2,$2)', [organisation, id]);
    }
    app = await startApp(fixture.env);
    const ownerCookie = sessionCookie(fixture.env.AUTH_SECRET, owner);
    const request = (path = '', method = 'GET', body?: unknown, cookie = ownerCookie, origin?: string) => fetch(app!.baseURL + `/api/v1/roles/${role}/candidates` + path, {
      method, headers: { Cookie: cookie, Origin: origin ?? app!.baseURL, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const person = { name: 'Meera Pillai', email: 'meera@example.com' };
    assert.equal((await request('', 'POST', person)).status, 409);
    const approval = await fetch(app.baseURL + `/api/v1/roles/${role}/plans/approve`, { method: 'POST', headers: { Cookie: ownerCookie, Origin: app.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ action: 'approve', version: 1 }) });
    assert.equal(approval.status, 200);
    const issue = async (path = '', body: unknown = person) => {
      const response = await request(path, 'POST', body);
      assert.equal(response.status, 201, await response.clone().text());
      return (await response.json()).data;
    };
    const first = await issue();
    const other = await issue('', { name: 'Arjun Nair', email: 'arjun@example.com' });
    const token = (issued: typeof first) => new URL(issued.url).pathname.split('/').at(-1)!;
    const admit = (issued: typeof first, candidate = issued.candidateId, cookie = '', value = token(issued)) => request(`/${candidate}/admission`, 'POST', { token: value }, cookie);
    const denied = async (response: Response) => {
      assert.equal(response.status, 403, await response.clone().text());
      const text = await response.text(); assert.ok(!text.includes(person.name)); assert.ok(!text.includes(person.email));
    };
    const [inviteId, secret] = token(first).split('.');
    assert.match(secret, /^[a-f0-9]{64}$/);
    const stored = (await fixture.database.query('SELECT * FROM candidates."Invitation" WHERE id=$1', [inviteId])).rows[0];
    assert.equal(stored.secretHash, createHash('sha256').update(secret).digest('hex'));
    assert.equal(stored.rubricVersionId, (await fixture.database.query('SELECT id FROM roles."RoleRubricVersion" WHERE "roleId"=$1 AND "approvedAtUtc" IS NOT NULL', [role])).rows[0].id);
    assert.equal(new Date(stored.expiresAtUtc).getTime() - new Date(stored.createdAtUtc).getTime(), 7 * 86400000);
    assert.ok(!JSON.stringify(stored).includes(secret));
    await denied(await admit(first, other.candidateId));
    await denied(await admit(first, first.candidateId, '', inviteId + '.' + 'f'.repeat(64)));
    const replacement = await issue(`/${first.candidateId}/invitations`, {});
    await denied(await admit(first));
    const expired = await issue('', { name: 'Expired volunteer', email: 'expired@example.com' });
    await fixture.database.query('UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval \'1 second\' WHERE id=$1', [token(expired).split('.')[0]]);
    await denied(await admit(expired));
    const admitted = await admit(replacement);
    assert.equal(admitted.status, 200, await admitted.clone().text());
    const browserCookie = admitted.headers.get('set-cookie')!.split(';')[0];
    assert.match(admitted.headers.get('set-cookie')!, /HttpOnly/i);
    assert.match(admitted.headers.get('set-cookie')!, /SameSite=lax/i);
    const session = (await admitted.json()).data;
    assert.ok(session.sessionId);
    await denied(await admit(replacement));
    await denied(await admit(replacement, replacement.candidateId, browserCookie + 'forged'));
    assert.equal((await (await admit(replacement, replacement.candidateId, browserCookie)).json()).data.sessionId, session.sessionId);
    // Simulate the later interview lifecycle only; admission itself must create each attempt.
    await fixture.database.query('UPDATE candidates."InterviewSession" SET status=\'Completed\', "startedAtUtc"=now()-interval \'15 minutes\', "endedAtUtc"=now() WHERE id=$1', [session.sessionId]);
    const next = await issue(`/${first.candidateId}/invitations`, {});
    const nextAdmission = await admit(next);
    assert.equal(nextAdmission.status, 200);
    const nextSession = (await nextAdmission.json()).data;
    assert.notEqual(nextSession.sessionId, session.sessionId);
    await app.stop(); app = await startApp(fixture.env);
    const listResponse = await request(); assert.equal(listResponse.status, 200);
    const list = (await listResponse.json()).data;
    const row = list.items.find((item: { id: string }) => item.id === first.candidateId);
    assert.equal(row.name, person.name); assert.equal(row.attempts, 2);
    assert.equal(row.session.id, nextSession.sessionId);
    assert.equal((await fixture.database.query('SELECT status FROM candidates."InterviewSession" WHERE id=$1', [session.sessionId])).rows[0].status, 'Completed');
    assert.ok(!JSON.stringify(list).includes('secretHash'));
    const filtered = async (view: string) => (await (await request('?view=' + view)).json()).data;
    assert.equal((await filtered('ended')).total, 0); // An earlier completed attempt is not the latest attempt.
    assert.deepEqual((await filtered('progress')).items.map((item: { id: string }) => item.id), [first.candidateId]);
    assert.deepEqual((await filtered('attention')).items.map((item: { id: string }) => item.id), [expired.candidateId]);
    // Exercise the list's real keyset boundary, not its SQL implementation.
    for (let index = 0; index < 24; index++) await issue('', { name: `Volunteer ${index}`, email: `volunteer${index}@example.com` });
    const firstPage = (await (await request()).json()).data;
    assert.equal(firstPage.items.length, 25); assert.equal(firstPage.total, 27); assert.equal(firstPage.hasNext, true);
    const cursor = (row: { id: string; updatedAtUtc: string }, direction: string) => '?' + new URLSearchParams({ cursorId: row.id, cursorTime: row.updatedAtUtc, direction });
    const secondPage = (await (await request(cursor(firstPage.items.at(-1), 'next'))).json()).data;
    assert.equal(secondPage.items.length, 2); assert.equal(secondPage.hasNext, false);
    assert.equal(new Set([...firstPage.items, ...secondPage.items].map(item => item.id)).size, 27);
    const back = (await (await request(cursor(secondPage.items[0], 'previous'))).json()).data;
    assert.deepEqual(back.items.map((item: { id: string }) => item.id), firstPage.items.map((item: { id: string }) => item.id));
    for (const [cookie, status] of [['', 401], [ownerCookie + 'forged', 401], [sessionCookie(fixture.env.AUTH_SECRET, owner, 1), 401], [sessionCookie(fixture.env.AUTH_SECRET, foreign), 403], [sessionCookie(fixture.env.AUTH_SECRET, recruiter), 404]] as const) {
      for (const [path, method, body] of [['', 'GET', undefined], ['', 'POST', person], [`/${first.candidateId}/invitations`, 'POST', {}]] as const) {
        assert.equal((await request(path, method, body, cookie)).status, status);
      }
    }
    assert.equal((await request('', 'POST', person, ownerCookie, 'https://other.example')).status, 403);
    assert.equal((await request('', 'POST', { ...person, name: ' ' })).status, 400);
    assert.equal((await request(`/${crypto.randomUUID()}/invitations`, 'POST', {})).status, 404);
    const draft = await fetch(app.baseURL + `/api/v1/roles/${role}/plans`, { method: 'PUT', headers: { Cookie: ownerCookie, Origin: app.baseURL, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', version: 1, plan: rubric }) });
    assert.equal(draft.status, 200);
    assert.equal((await request('', 'POST', person)).status, 409);
    assert.equal((await request(`/${first.candidateId}/invitations`, 'POST', {})).status, 409);
    await fixture.database.query('UPDATE core."AccountOrganisation" SET "deletedAtUtc"=now() WHERE "accountId"=$1', [owner]);
    assert.equal((await request()).status, 403);
    assert.equal((await request(`/${first.candidateId}/invitations`, 'POST', {})).status, 403);
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await app?.stop(); await fixture.dispose(); }
});
