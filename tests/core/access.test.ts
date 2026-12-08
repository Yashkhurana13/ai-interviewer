import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { encode } from 'next-auth/jwt';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';
import { signInWithGoogle } from '../../e2e/api/google.ts';

// Gate: real HTTP must refuse forged, cross-organisation and removed access.
// Regression: trusting headers, session role or cached membership grants private records.
// New, closest none. Database writes below emulate removal by an operator, since team administration is explicitly later work.
// No production test seam: Google alone is replaced at its HTTP boundary.
test('Google sign-in restricts recruiter access and reloads membership at the real account endpoint', async () => {
  const fixture = await createEnvironment();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch();
    app = await startApp(fixture.env);
    const endpoint = () => `${app!.baseURL}/api/v1/account`;
    for (const headers of [{}, { 'x-account-id': 'owner@example.test', 'x-organisation-id': fixture.env.ORGANISATION_ID },
      { cookie: 'authjs.session-token=forged.owner.identity' }]) {
      const response = await fetch(endpoint(), { headers });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, 'SIGN_IN_REQUIRED');
    }
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${app.baseURL}/sign-in`);
    await signInWithGoogle(page);
    const permitted = await context.request.get(endpoint());
    assert.equal(permitted.status(), 200, await permitted.text());
    const account = (await permitted.json()).data;
    assert.equal(account.email, fixture.env.OWNER_EMAIL);
    assert.equal(account.organisation.id, fixture.env.ORGANISATION_ID);
    assert.equal(account.role, 'admin');
    assert.equal('googleSubject' in account, false);
    // A signed session belonging to another organisation still has no access here.
    const foreignId = '019b28c0-0000-7000-8000-000000000099';
    await fixture.database.query(`INSERT INTO core."Organisation" (id,name) VALUES ('019b28c0-0000-7000-8000-000000000098','Other organisation')`);
    await fixture.database.query(`INSERT INTO core."Account" (id,email) VALUES ($1,'other@example.test')`, [foreignId]);
    await fixture.database.query(`INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId")
      VALUES ('019b28c0-0000-7000-8000-000000000098',$1,'admin',$1,$1)`, [foreignId]);
    const foreign = await encode({ secret: fixture.env.AUTH_SECRET, salt: 'authjs.session-token', token: { sub: foreignId } });
    const otherOrganisation = await fetch(endpoint(), { headers: { cookie: `authjs.session-token=${foreign}` } });
    assert.equal(otherOrganisation.status, 403);
    // Persistence survives an app-process restart, with the same signed cookie.
    const oldURL = app.baseURL;
    await app.stop();
    app = await startApp(fixture.env);
    const cookie = (await context.cookies(oldURL)).map(value => `${value.name}=${value.value}`).join('; ');
    const persisted = await fetch(endpoint(), { headers: { cookie } });
    assert.equal(persisted.status, 200);
    assert.equal((await persisted.json()).data.id, account.id);
    await fixture.database.query('UPDATE core."AccountOrganisation" SET "deletedAtUtc" = now() WHERE "accountId" = $1', [account.id]);
    const removed = await fetch(endpoint(), { headers: { cookie } });
    assert.equal(removed.status, 403);
    assert.equal((await removed.json()).error.code, 'ACCESS_DENIED');
    await context.close();
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await browser?.close(); await app?.stop(); await fixture.dispose(); }
});
