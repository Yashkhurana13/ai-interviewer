import './speech-disclosure.test.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnvironment, olderLink, startApp } from '../../e2e/fixtures/app.mjs';
import { sessionCookie } from '../../e2e/api/session.ts';
import { rubric } from '../plans/fixture.ts';

// Contract: the running API stores the disclosure actually accepted by the bound browser;
// missing choices, another session or a changed provider never grant capture permission.
// Regression: capture trusts an old consent flag, client disclosure or session id alone.
// New; closest invitations.test.ts proves admission, but never accepts or checks consent.
// Real HTTP and Postgres own this contract; no production seam or fake controls the result.
test('Consent precedes capture and persists its version, choices and disclosure only for the admitted session', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    const role = (await fixture.database.query('INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId") VALUES ($1,\'Backend Engineer\',\'Build services\',\'SDE 2\',900,$2,$2) RETURNING id', [fixture.env.ORGANISATION_ID, owner])).rows[0].id;
    await fixture.database.query('INSERT INTO roles."RoleRubricVersion" ("organisationId","roleId",plan,"providerProfile","plannerModel","promptHash","createdByAccountId","modifiedByAccountId") VALUES ($1,$2,$3,\'dev\',\'test-model\',\'test-prompt\',$4,$4)', [fixture.env.ORGANISATION_ID, role, rubric, owner]);
    app = await startApp({ ...fixture.env, PROVIDER_PROFILE: 'dev' });
    const headers = { Cookie: sessionCookie(fixture.env.AUTH_SECRET, owner), Origin: app.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() };
    assert.equal((await fetch(app.baseURL + `/api/v1/roles/${role}/plans/approve`, { method: 'POST', headers, body: JSON.stringify({ action: 'approve', version: 1 }) })).status, 200);
    const issue = async (name: string) => {
      // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
      const added = await fetch(app!.baseURL + `/api/v1/roles/${role}/candidates`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ name, email: name + '@example.com' }) });
      assert.equal(added.status, 201);
      const response = await fetch(app!.baseURL + `/api/v1/roles/${role}/candidates/${(await added.json()).data.candidateId}/invitations`, { method: 'POST', headers, body: '{}' });
      assert.equal(response.status, 201);
      return new URL(await olderLink(app!.baseURL, (await response.json()).data.url)).pathname.split('/').at(-1)!;
    };
    const token = await issue('Meera');
    const call = (body: unknown, cookie = '', origin = app!.baseURL) => fetch(app!.baseURL + '/api/v1/candidate/consent', { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const opened = await call({ action: 'open', token });
    assert.equal(opened.status, 200, await opened.clone().text());
    const cookie = opened.headers.get('set-cookie')!.split(';')[0];
    const initial = (await opened.json()).data;
    assert.equal(initial.captureAllowed, false);
    const accepted = { action: 'accept', token, sessionId: initial.sessionId, version: initial.disclosure.version, recording: true, processing: true };
    const status = () => fetch(app!.baseURL + '/api/v1/candidate/consent?' + new URLSearchParams({ token }), { headers: { Cookie: cookie } });
    assert.equal((await call({ ...accepted, processing: false }, cookie)).status, 400);
    assert.equal((await call({ ...accepted, sessionId: crypto.randomUUID() }, cookie)).status, 403);
    assert.equal((await call(accepted)).status, 403);
    assert.equal((await call(accepted, cookie, 'https://elsewhere.example')).status, 403);
    assert.equal((await call({ ...accepted, version: 'obsolete' }, cookie)).status, 409);
    const other = await call({ action: 'open', token: await issue('Arjun') });
    assert.equal((await call(accepted, other.headers.get('set-cookie')!.split(';')[0])).status, 403);
    assert.equal((await status()).status, 403);
    const before = Date.now();
    assert.equal((await call(accepted, cookie)).status, 200);
    assert.equal((await status()).status, 200);
    const saved = (await fixture.database.query('SELECT consent FROM candidates."InterviewSession" WHERE id=$1', [initial.sessionId])).rows[0].consent;
    assert.equal(saved.version, initial.disclosure.version);
    assert.deepEqual(saved.disclosure, initial.disclosure);
    assert.equal(saved.recording, true); assert.equal(saved.processing, true);
    assert.ok(Date.parse(saved.acceptedAtUtc) >= before && Date.parse(saved.acceptedAtUtc) <= Date.now());
    await app.stop(); app = await startApp({ ...fixture.env, PROVIDER_PROFILE: 'dev' });
    assert.equal((await status()).status, 200);
    // The checked-in showcase profile changes the actual disclosure, with no test-only override.
    await app.stop(); app = await startApp({ ...fixture.env, PROVIDER_PROFILE: 'showcase' });
    assert.equal((await status()).status, 403);
    assert.equal((await call(accepted, cookie)).status, 409);
    const updated = (await (await call({ action: 'open', token }, cookie)).json()).data;
    assert.notEqual(updated.disclosure.version, saved.version);
    assert.match(updated.disclosure.text, /OpenAI/);
    assert.equal(updated.captureAllowed, false);
    assert.equal((await call({ ...accepted, version: updated.disclosure.version }, cookie)).status, 200);
    assert.equal((await call({ action: 'refuse', token, sessionId: initial.sessionId }, cookie)).status, 200);
    assert.equal((await status()).status, 403);
    assert.equal((await fixture.database.query('SELECT consent FROM candidates."InterviewSession" WHERE id=$1', [initial.sessionId])).rows[0].consent, null);
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await app?.stop(); await fixture.dispose(); }
});
