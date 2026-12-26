// The full CI entry: real build, disposable Postgres, endpoint checks and browser journeys.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as pollDelay } from 'node:timers/promises';
import pg from 'pg';
import { hash } from 'argon2';
import { run } from '../e2e/fixtures/app.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const container = `proto-check-${randomUUID()}`;
let started = false;
try {
  let databaseURL = process.env.TEST_DATABASE_URL;
  if (!databaseURL) {
    const password = randomUUID();
    execFileSync('docker', ['run', '--detach', '--rm', '--name', container,
      '-e', `POSTGRES_PASSWORD=${password}`, '-p', '127.0.0.1::5432', 'postgres:18-bookworm',
      'postgres', '-c', 'shared_preload_libraries=pg_stat_statements'], { stdio: 'inherit' });
    started = true;
    const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', container], { encoding: 'utf8' }));
    databaseURL = `postgresql://postgres:${password}@127.0.0.1:${ports['5432/tcp'][0].HostPort}/postgres`;
  }
  const deadline = Date.now() + 60000;
  const pool = new pg.Pool({ connectionString: databaseURL, connectionTimeoutMillis: 1000 });
  try {
    for (;;) {
      try { await pool.query('SELECT 1'); break; }
      catch (error) { if (Date.now() >= deadline) throw error; await pollDelay(100); }
    }
  } finally { await pool.end(); }
  const env = { ...process.env, TEST_DATABASE_URL: databaseURL, DATABASE_URL: databaseURL,
    AUTH_URL: 'http://localhost:3000', AUTH_SECRET: randomUUID() + randomUUID(),
    OWNER_PASSWORD_HASH: await hash(randomUUID()),
    ORGANISATION_ID: '019b28c0-0000-7000-8000-000000000001', ORGANISATION_NAME: 'Build check',
    OWNER_EMAIL: 'owner@example.test', APP_ENV: 'test',
    LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'build-check', LIVEKIT_API_SECRET: randomUUID(), NEXT_TELEMETRY_DISABLED: '1' };
  // The recording join test runs real ffmpeg. CI runners do not all carry it; a developer installs it once.
  if (process.env.CI) await run('bash', ['-c', 'command -v ffmpeg > /dev/null || (sudo apt-get update --quiet && sudo apt-get install --yes --no-install-recommends ffmpeg)'], env);
  await run('uv', ['sync', '--frozen', '--directory', 'apps/agent'], env);
  await run('uv', ['run', '--frozen', '--directory', 'apps/agent', 'pytest'], env);
  await run(npm, ['run', 'build'], env);
  await run(npm, ['run', 'typecheck'], env);
  // CI has the actual Edge: every browser test there at night, the complete journey on a pull request.
  const nightly = process.env.GITHUB_EVENT_NAME === 'schedule';
  const browsers = process.env.CI ? ['chromium', 'msedge'] : ['chromium'];
  const installArgs = ['node_modules/playwright/cli.js', 'install', ...(process.env.CI ? ['--with-deps'] : []), ...browsers];
  await run(process.execPath, installArgs, env);
  await run(npm, ['run', 'test:core'], env);
  await run(process.execPath, ['--import', 'tsx', '--test', 'tests/jobs/worker.test.ts', 'tests/jobs/new-job-due.test.ts', 'tests/plans/interview-plan.test.ts', 'tests/plans/candidate-plan-access.test.ts', 'tests/privacy/retention.test.ts', 'tests/email/delivery.test.ts', 'tests/email/confirmation.test.ts', 'tests/scheduling/booking.test.ts', 'tests/scheduling/timeline.test.ts', 'tests/privacy/deletion.test.ts', 'tests/privacy/role-close.test.ts', 'tests/recordings/segments.test.ts', 'tests/recordings/segment-recovery.test.ts', 'tests/interviews/end-push.test.ts', 'tests/interviews/lifecycle.test.ts', 'tests/scoring/scorecard.test.ts', 'tests/scoring/recommendation.test.ts', 'tests/scoring/access.test.ts'], env);
  // Each browser test has its own app, database and ports. Two at a time on CI keeps the nightly run, which
  // repeats them all in Edge, well inside the job's hour.
  await run(npm, ['run', 'test:browser', '--', ...(process.env.CI ? [] : ['--project=desktop'])],
    process.env.CI ? { WORKERS: '2', ...env, ...(!nightly && { EDGE_JOURNEY_ONLY: '1' }) } : env);
} finally {
  if (started) execFileSync('docker', ['stop', container], { stdio: 'inherit' });
}
