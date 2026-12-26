import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

type Waiting = { room: string; sessionId: string; firstName: string; topics: string[]; endAt: string; listening: boolean; said: number };
// The real interviewer worker process, with stand-in speech and models.
export async function interviewer(env: Record<string, string>) {
  const backup = mkdtempSync(path(tmpdir(), 'interviewer-')), calls: Waiting[] = []; let output = '';
  const worker = spawn('uv', ['run', '--frozen', 'python', 'tests/waiting_worker.py', 'start'], { cwd: 'apps/agent', detached: true,
    env: { ...process.env, ...env, PYTHONPATH: '.', BACKUP_DIR: backup, BACKCHANNEL_ENABLED: 'false', APP_ENV: 'test' } });
  const read = (chunk: Buffer) => {
    output += chunk;
    calls.splice(0, calls.length, ...[...output.matchAll(/^WAITING (.*)\n/gm)].map(match => JSON.parse(match[1])));
  };
  const spoken = () => [...output.matchAll(/^SPOKE (.*)\n/gm)].map(match => JSON.parse(match[1]) as { to: string[]; text: string; listening: boolean });
  worker.stdout.on('data', read); worker.stderr.on('data', read);
  const until = async (done: () => unknown, what: string) => {
    for (const end = Date.now() + 60_000; !done();) { if (Date.now() > end || worker.exitCode !== null) throw new Error(`The worker did not ${what}: ${output.slice(-3000)}`); await pause(100); }
  };
  const stop = async () => {
    if (worker.exitCode === null && worker.signalCode === null) { process.kill(-worker.pid!, 'SIGKILL'); await once(worker, 'exit'); }
    rmSync(backup, { recursive: true, force: true });
  };
  try { await until(() => output.includes('registered worker'), 'register'); } catch (error) { await stop(); throw error; }
  return { calls, stop, spoken, takes: async (count: number) => { await until(() => calls.length >= count, `take call ${count}`); return calls[count - 1]; },
    speaks: async () => { await until(() => spoken().length > 0, 'speak'); return spoken()[0]; } };
}
