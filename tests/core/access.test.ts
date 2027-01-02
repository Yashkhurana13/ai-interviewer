import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createEnvironment, startApp, ownerPassword } from '../../e2e/fixtures/app.mjs';
import { sessionCookie } from '../../e2e/api/session.ts';

// Contract change: Google admission is replaced by fixed env credentials and a seven-day signed cookie.
// Extend this endpoint test: it already owns membership, organisation and restart checks.
// Credible regressions: accepting a forged/expired cookie, leaking a password, or retaining a Google route.
// Browser tests own keyboard/theme/session lifecycle; this real HTTP/database boundary owns access rules.
// No production seam. The independent test signer creates claims unavailable through owner login.
test('Single env owner login restricts recruiter access and refuses invalid sessions at real endpoints', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    // Use the operator's actual script, then prove its output works at the real login endpoint.
    const hash = execFileSync(process.execPath, ['scripts/hash-password.mjs'], { input: ownerPassword, encoding: 'utf8' }).trim();
    assert.match(hash, /^\$argon2id\$v=19\$/);
    fixture.env.OWNER_PASSWORD_HASH = hash;
    // A missing room setting stops the start and names itself, not the first candidate's interview.
    await assert.rejects(startApp({ ...fixture.env, LIVEKIT_API_KEY: '' }), /LIVEKIT_API_KEY/);
    app = await startApp(fixture.env);
    const endpoint = () => `${app!.baseURL}/api/v1/account`;
    const login = (body: unknown, origin = app!.baseURL) => fetch(`${app!.baseURL}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
    });
    const credentials = { email: fixture.env.OWNER_EMAIL, password: ownerPassword };
    for (const headers of [{}, { 'x-account-id': credentials.email, 'x-organisation-id': fixture.env.ORGANISATION_ID },
      { cookie: 'screenly.session=forged.owner.identity' }]) {
      const response = await fetch(endpoint(), { headers });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, 'SIGN_IN_REQUIRED');
    }
    for (const body of [{ ...credentials, email: 'unlisted@example.test' }, { ...credentials, password: 'wrong-password' }]) {
      const response = await login(body);
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.equal((await response.json()).error.message, 'Email or password is incorrect. Check both and try again.');
    }
    for (const body of [{ email: credentials.email }, { ...credentials, password: '' }, { ...credentials, organisationId: 'forged' }]) {
      const response = await login(body);
      assert.equal(response.status, 400);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.equal((await response.json()).error.message, 'Enter a valid email and your password, then try again.');
    }
    assert.equal((await login(credentials, 'https://other.example')).status, 403);
    const signedIn = await login(credentials);
    assert.equal(signedIn.status, 200);
    const loginText = await signedIn.text();
    assert.equal(loginText.includes(ownerPassword), false);
    assert.equal(loginText.includes(hash), false);
    const setCookie = signedIn.headers.get('set-cookie')!;
    assert.match(setCookie, /Max-Age=604800/i);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=lax/i);
    assert.match(setCookie, /Path=\//i);
    const cookie = setCookie.split(';')[0];
    const permitted = await fetch(endpoint(), { headers: { cookie } });
    assert.equal(permitted.status, 200);
    const account = (await permitted.json()).data;
    assert.equal(account.email, fixture.env.OWNER_EMAIL);
    assert.equal(account.organisation.id, fixture.env.ORGANISATION_ID);
    assert.equal(account.role, 'admin');
    assert.equal('googleSubject' in account, false);
    const [payload, signature] = cookie.slice(cookie.indexOf('=') + 1).split('.');
    for (const invalid of [sessionCookie(fixture.env.AUTH_SECRET, account.id, Math.floor(Date.now() / 1000) - 1),
      sessionCookie('a-different-signing-secret', account.id), `screenly.session=${payload}.${signature[0] === 'a' ? 'b' : 'a'}${signature.slice(1)}`,
      cookie.replace(payload, Buffer.from(JSON.stringify({ sub: account.id, exp: 9999999999 })).toString('base64url'))]) {
      assert.equal((await fetch(endpoint(), { headers: { cookie: invalid } })).status, 401);
    }
    // A correctly signed identity belonging to another organisation still has no access here.
    const foreignId = '019b28c0-0000-7000-8000-000000000099';
    await fixture.database.query(`INSERT INTO core."Organisation" (id,name) VALUES ('019b28c0-0000-7000-8000-000000000098','Other organisation')`);
    await fixture.database.query(`INSERT INTO core."Account" (id,email) VALUES ($1,'other@example.test')`, [foreignId]);
    await fixture.database.query(`INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId")
      VALUES ('019b28c0-0000-7000-8000-000000000098',$1,'admin',$1,$1)`, [foreignId]);
    assert.equal((await fetch(endpoint(), { headers: { cookie: sessionCookie(fixture.env.AUTH_SECRET, foreignId) } })).status, 403);
    for (const path of ['/api/auth/callback/google', '/api/auth/signin/google', '/api/auth/providers', '/api/auth/session']) {
      for (const method of ['GET', 'POST']) assert.equal((await fetch(`${app.baseURL}${path}`, { method })).status, 404);
    }
    assert.equal((await fetch(`${app.baseURL}/api/auth/logout`, { method: 'POST', headers: { cookie, Origin: 'https://other.example' } })).status, 403);
    const signedOut = await fetch(`${app.baseURL}/api/auth/logout`, { method: 'POST', headers: { cookie, Origin: app.baseURL } });
    assert.equal(signedOut.status, 200);
    assert.match(signedOut.headers.get('set-cookie')!, /screenly\.session=;.*Max-Age=0/i);
    // Persistence survives a process restart, with the same signed session.
    const previousOutput = app.output();
    // Extend the restart check: an idle browser connection must not hold teardown open.
    // A killed server may reset the socket; other socket errors must still fail this check.
    // Reuse the real restart boundary: repeated shutdown previously threw ESRCH after SIGKILL.
    // No production seam; extend this check because it already owns idle-server teardown.
    const idle = createConnection({ host: '127.0.0.1', port: Number(new URL(app.baseURL).port) });
    let socketError: Error | undefined;
    idle.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ECONNRESET') socketError = error;
    });
    const closed = new Promise<void>(resolve => idle.once('close', () => resolve()));
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await once(idle, 'connect');
      await Promise.race([
        Promise.all([app.stop(), closed]),
        new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error('App stop waited for an idle connection')), 3000); }),
      ]);
      await assert.doesNotReject(app.stop());
      assert.equal(socketError, undefined);
    } finally { clearTimeout(deadline); idle.destroy(); }
    app = await startApp(fixture.env);
    const persisted = await fetch(endpoint(), { headers: { cookie } });
    assert.equal(persisted.status, 200);
    assert.equal((await persisted.json()).data.id, account.id);
    await fixture.database.query('UPDATE core."AccountOrganisation" SET "deletedAtUtc" = now() WHERE "accountId" = $1', [account.id]);
    const removed = await fetch(endpoint(), { headers: { cookie } });
    assert.equal(removed.status, 403);
    assert.equal((await removed.json()).error.code, 'ACCESS_DENIED');
    const deniedPage = await (await fetch(`${app.baseURL}/sign-in`, { headers: { cookie } })).text();
    assert.match(deniedPage, /Access unavailable/);
    assert.match(deniedPage, /Sign out/);
    assert.equal((await login(credentials)).status, 401);
    let limited: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt++) {
      limited = await login({ ...credentials, password: 'wrong-password' });
      if (limited.status === 429) break;
    }
    assert.equal(limited!.status, 429);
    assert.equal(limited!.headers.get('retry-after'), '60');
    assert.equal((await limited!.json()).error.message, 'Too many sign-in attempts. Wait one minute and try again.');
    const output = previousOutput + app.output();
    assert.equal(output.includes(ownerPassword), false);
    assert.equal(output.includes(hash), false);
    assert.equal(output.includes('wrong-password'), false);
  } finally { await app?.stop(); await fixture.dispose(); }
});

// Contract: disposing a fixture closes its pooled connections before dropping its database.
// Regression: pg Pool.end resolves before its sockets close; DROP FORCE can kill those clients.
// New; closest the access restart test owns app shutdown, not pooled database teardown.
// Real Postgres and the existing fixture; no mock or production seam.
test('Disposable databases close pooled connections without terminating them', async () => {
  const errors: string[] = [];
  for (let round = 0; round < 5; round++) {
    const fixture = await createEnvironment();
    fixture.database.on('error', error => errors.push(error.message));
    try {
      await Promise.all(Array.from({ length: 10 }, () => fixture.database.query('SELECT 1')));
    } finally { await fixture.dispose(); }
  }
  assert.deepEqual(errors, [], 'Closing the pool must finish before the database is dropped');
});
