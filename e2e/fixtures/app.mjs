import { mailServer } from './mail.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as pollDelay } from 'node:timers/promises';
import pg from 'pg';
import { hash } from 'argon2';

export const ownerEmail = 'owner@example.test';
export const ownerPassword = 'Owner-demo-2026!';

const root = process.cwd();
export async function run(command, args, env = process.env) {
  const child = spawn(command, args, { env, stdio: 'inherit', cwd: root });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw new Error(`${command} failed (${code}).`);
}
export async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}
const databases = new Map();
// Turns a link into one made before booking existed, which opens the interview without a booked time.
// The app makes no such links any more, so only the stored mark can say it. Returns the link.
export async function olderLink(baseURL, link) {
  const client = new pg.Client({ connectionString: databases.get(baseURL) });
  await client.connect();
  try { await client.query('UPDATE candidates."Invitation" SET "bookingRequired"=false WHERE id=$1', [new URL(link).pathname.split('/').at(-1).split('.')[0]]); }
  finally { await client.end(); }
  return link;
}
export async function startApp(env) {
  try { await access(resolve('apps/web/.next/BUILD_ID')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Build the app with npm run build before browser or endpoint checks.');
  }
  const port = await freePort();
  const baseURL = `http://localhost:${port}`;
  databases.set(baseURL, env.DATABASE_URL);
  let output = '';
  const child = spawn(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'start', resolve('apps/web'), '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: root, env: { ...env, NODE_ENV: 'production', AUTH_URL: baseURL }, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', value => { output = (output + value).slice(-12000); });
  child.stderr.on('data', value => { output = (output + value).slice(-12000); });
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    if (process.platform === 'win32') await run('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    // Disposable servers must stop even when a browser leaves an idle connection open.
    else process.kill(-child.pid, 'SIGKILL');
    await exited;
  }
  try {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline && child.exitCode === null) {
      try { if ((await fetch(`${baseURL}/health`, { signal: AbortSignal.timeout(1000) })).ok) return { baseURL, stop, output: () => output }; } catch { /* bounded readiness check */ }
      await pollDelay(100);
    }
    throw new Error(`App did not start.\n${output}`);
  } catch (error) { await stop(); throw error; }
}
export async function createEnvironment() {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Use npm test to start disposable Postgres, or set TEST_DATABASE_URL to a disposable Postgres cluster.');
  const home = await mkdtemp(resolve(tmpdir(), 'proto-test-'));
  const mail = await mailServer();
  const name = `proto_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: resolve(home, '.config'),
    DATABASE_URL: url.href, AUTH_URL: "http://127.0.0.1:3000",
    AUTH_SECRET: randomUUID() + randomUUID(), OWNER_PASSWORD_HASH: await hash(ownerPassword),
    ORGANISATION_ID: '019b28c0-0000-7000-8000-000000000001', ORGANISATION_NAME: 'PROTO test organisation', OWNER_EMAIL: ownerEmail, APP_ENV: 'test',
    // Checked at start-up. Tests that open rooms point these at their own LiveKit server.
    LIVEKIT_URL: 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'test-key', LIVEKIT_API_SECRET: randomUUID(), NEXT_TELEMETRY_DISABLED: '1',
    // Candidate email goes to a stand-in mail service (mail.mjs), never to a real inbox.
    RESEND_API_URL: mail.url, RESEND_API_KEY: 'test-mail-key', RESEND_FROM: 'PROTO hiring <interviews@example.test>',
    INTERVIEW_REPLY_TO: 'hiring@example.test', EMAIL_DELIVERY_KEY: randomUUID() + randomUUID() };
  await admin.query(`CREATE DATABASE "${name}"`);
  const database = new pg.Pool({ connectionString: url.href });
  // Pool.end() can resolve before its clients close; DROP FORCE must wait for them.
  const connections = new Set();
  database.on('connect', client => {
    const closed = new Promise(resolve => client.once('end', resolve));
    connections.add(closed);
    closed.then(() => connections.delete(closed));
  });
  try {
    await run(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], env);
    await run(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], env);
  } catch (error) { await mail.dispose(); await database.end(); await Promise.all(connections); await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`); await admin.end(); await rm(home, { recursive: true }); throw error; }
  return { env, database, mail, async dispose() {
    await mail.dispose();
    await database.end(); await Promise.all(connections);
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
    await rm(home, { recursive: true, force: true });
  } };
}
