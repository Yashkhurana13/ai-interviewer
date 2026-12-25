import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

// New; closest worker.test.ts claims scheduled jobs once, so it saw this only by chance.
// Regression: a job stored to the millisecond rounds up past now() and is not yet due
// in the claim that created it. That happens to about half of claims, so repeat.
test('a claim on an empty queue always returns the job it has just scheduled', async () => {
  const fixture = await createEnvironment();
  const secret = randomUUID() + randomUUID();
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    app = await startApp({ ...fixture.env, JOB_WORKER_SECRET: secret });
    for (let attempt = 1; attempt <= 30; attempt++) {
      await fixture.database.query('TRUNCATE jobs."Job"');
      const response = await fetch(`${app.baseURL}/api/internal/jobs/claim`, {
        method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(response.status, 200);
      assert.ok((await response.json()).data, `Claim ${attempt} returned no job`);
    }
  } finally {
    await app?.stop();
    await fixture.dispose();
  }
});

// New; the test above covers jobs the claim itself creates, not one that the app saves.
// Regression: the app's clock runs ahead of the database's, as seen under load, so the time the app
// gives a new job is still in the future for the queue and the email waits.
test('a job the app saves for now is due at once, also when the app clock runs ahead', async () => {
  const f = await planningFixture(interviewPlan);
  try {
    await f.restart({ NODE_OPTIONS: `--require "${resolve('tests/jobs/clock-ahead.cjs')}"` });
    const added = await fetch(`${f.baseURL}/api/v1/roles/${f.role}/candidates`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ name: 'Meera Pillai', email: 'meera@example.test' }) });
    assert.equal(added.status, 201, await added.clone().text());
    assert.equal((await f.job('send_invite', await f.claim('send_invite'))).status, 200);
  } finally { await f.stop(); }
});
