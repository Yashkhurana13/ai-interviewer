import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createEnvironment, startApp } from '../../e2e/fixtures/app.mjs';

// New; closest none: real Python -> HTTP -> Postgres owns durability and authentication.
// Regressions: unlocked claims, unfenced retries, missing uniqueness, or duplicate schedule.
// Extend this existing boundary to drain the new daily retention job without changing
// the heartbeat fencing contract. No additional test or production seam is needed.
// DB clock/lease changes simulate a stopped worker; no production test switches.
test('durable jobs support privacy and scoring work across retries and worker restarts', async () => {
  const fixture = await createEnvironment();
  const secret = randomUUID() + randomUUID();
  const previousEnvironment = { ...process.env };
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  let disconnect: (() => Promise<void>) | undefined;
  const request = async (action: string, body = {}, token = secret) => {
    const response = await fetch(`${app!.baseURL}/api/internal/jobs/${action}`, {
      method: 'POST', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const claimTarget = async (id: string) => {
    for (let poll = 0; poll < 10; poll++) {
      const next = (await request('claim')).body.data;
      if (!next || next.id === id) return next;
      // A real clock can cross a minute while the test runs. Finish unrelated heartbeats.
      assert.equal((await request(next.type, { id: next.id, claimToken: next.claimToken })).status, 200);
    }
    assert.fail('Too many unrelated jobs');
  };
  try {
    app = await startApp({ ...fixture.env, JOB_WORKER_SECRET: secret });
    for (const action of ['claim', 'heartbeat', 'fail']) {
      const denied = await request(action, {}, 'wrong');
      assert.equal(denied.status, 403);
      assert.equal(denied.body.error.message, 'Worker access was refused. Check the worker secret.');
    }
    assert.equal((await request('claim', { type: 'arbitrary' })).status, 400);
    const claims = await Promise.all([request('claim'), request('claim')]);
    const job = claims.map(x => x.body.data).find(x => x?.type === 'heartbeat');
    assert.ok(job);
    const claimed = claims.map(x => x.body.data).filter(Boolean);
    assert.equal(new Set(claimed.map(x => x.id)).size, claimed.length);
    for (const other of claimed.filter(x => x.id !== job.id))
      await request(other.type, { id: other.id, claimToken: other.claimToken });
    const scheduled = (await fixture.database.query('SELECT * FROM jobs."Job" WHERE type=\'heartbeat\'')).rows;
    const periods = scheduled.map(row => Math.floor(row.createdAtUtc.getTime() / 60000));
    assert.equal(new Set(periods).size, scheduled.length);
    for (const row of scheduled) {
      assert.equal(row.idempotencyKey, `heartbeat:${Math.floor(row.createdAtUtc.getTime() / 60000)}`);
      assert.equal(row.dueAtUtc.getTime(), row.createdAtUtc.getTime());
    }
    const key = (await fixture.database.query('SELECT "idempotencyKey" FROM jobs."Job" WHERE id=$1', [job.id])).rows[0].idempotencyKey;
    assert.equal((await fixture.database.query('SELECT count(*)::int AS n FROM jobs."Job" WHERE "idempotencyKey"=$1', [key])).rows[0].n, 1);
    assert.equal((await request('fail', { id: job.id, claimToken: job.claimToken })).status, 200);
    const retry = (await fixture.database.query('SELECT * FROM jobs."Job" WHERE id=$1', [job.id])).rows[0];
    assert.equal(retry.attempts, 1);
    assert.equal(retry.jobStatus, 'pending');
    assert.equal(retry.dueAtUtc.getTime() - retry.updatedAtUtc.getTime(), 2000);
    // Hold the retry clock ahead while HTTP assertions run, then advance it to due.
    await fixture.database.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()+interval '1 hour' WHERE id=$1`, [job.id]);
    assert.equal(await claimTarget(job.id), null);
    await fixture.database.query('UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1', [job.id]);
    const second = await claimTarget(job.id);
    assert.equal(second.id, job.id);
    await fixture.database.query('UPDATE jobs."Job" SET "claimExpiresAtUtc"=now() WHERE id=$1', [job.id]);
    const recovered = await claimTarget(job.id);
    assert.equal(recovered.id, job.id);
    assert.notEqual(recovered.claimToken, second.claimToken);
    assert.equal((await request('heartbeat', second)).status, 400); // reject extra fields
    assert.equal((await request('heartbeat', { id: second.id, claimToken: second.claimToken })).status, 409);
    assert.equal((await request('fail', { id: second.id, claimToken: second.claimToken })).status, 409);
    const receipt = { id: recovered.id, claimToken: recovered.claimToken };
    assert.equal((await request('heartbeat', receipt)).status, 200);
    assert.equal((await request('heartbeat', receipt)).status, 200);
    assert.equal((await fixture.database.query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [job.id])).rows[0].jobStatus, 'completed');
    assert.equal(await claimTarget(job.id), null);
    assert.equal((await fixture.database.query('SELECT count(*)::int AS n FROM jobs."Job" WHERE "idempotencyKey"=$1', [key])).rows[0].n, 1);
    // Repeated enqueue returns the first job. No alternate database-write layer.
    Object.assign(process.env, fixture.env);
    const { enqueue } = await import('../../apps/web/src/server/jobs/service');
    const { database } = await import('../../apps/web/src/server/core/database');
    disconnect = () => database().$disconnect();
    const input = { type: 'heartbeat', idempotencyKey: randomUUID() };
    const ids = await Promise.all([enqueue(input), enqueue(input)]);
    assert.equal(ids[0].id, ids[1].id);
    const child = spawn('uv', ['run', '--frozen', '--directory', 'apps/agent', 'python', '-m', 'jobs.runner'], {
      env: { ...fixture.env, JOB_WEB_URL: app.baseURL, JOB_WORKER_SECRET: secret }, stdio: 'pipe',
    });
    const exited = once(child, 'exit');
    const deadline = Date.now() + 60000;
    try {
      while (Date.now() < deadline) {
        const state = (await fixture.database.query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [ids[0].id])).rows[0].jobStatus;
        if (state === 'completed') break;
        if (child.exitCode !== null) assert.fail('Runner exited before completing the job');
        await wait(50);
      }
      assert.equal((await fixture.database.query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [ids[0].id])).rows[0].jobStatus, 'completed');
      const repeated = await enqueue(input);
      assert.equal(repeated.id, ids[0].id);
      assert.equal(repeated.jobStatus, 'completed');
      child.kill('SIGTERM');
      const result = await Promise.race([exited, wait(25000, null, { ref: false })]);
      assert.ok(result, 'Runner must exit after a stop signal');
      assert.ok(result[0] === 0 || result[1] === 'SIGTERM');
      const exhausted = await enqueue({ type: 'heartbeat', idempotencyKey: randomUUID() });
      for (let attempt = 1; attempt <= 5; attempt++) {
        const current = await claimTarget(exhausted.id);
        assert.equal(current.id, exhausted.id);
        assert.equal((await request('fail', { id: current.id, claimToken: current.claimToken })).status, 200);
        const row = (await fixture.database.query('SELECT * FROM jobs."Job" WHERE id=$1', [exhausted.id])).rows[0];
        assert.equal(row.dueAtUtc.getTime() - row.updatedAtUtc.getTime(), 2 ** attempt * 1000);
        await fixture.database.query('UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1', [exhausted.id]);
      }
      assert.equal((await fixture.database.query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [exhausted.id])).rows[0].jobStatus, 'failed');
    } finally {
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
    }
  } finally {
    await disconnect?.();
    process.env = previousEnvironment;
    await app?.stop();
    await fixture.dispose();
  }
});
