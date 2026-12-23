import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';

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
