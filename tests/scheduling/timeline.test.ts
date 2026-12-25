import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { test } from 'node:test';
import { interviewFixture } from '../interviews/started-interview';
import { interviewPlan } from '../plans/fixture';

// Contract (Scheduling, Done when 4): the worker sends the reminder 10 minutes before a booked start and,
// 5 minutes before, opens one room with one call for the interviewer that carries the saved plan and the
// booked start and end. The interviewer's own place in the room is what counts as ready: if it is not there
// a minute later it is called again, three times at most. Nothing runs early. A missing plan gets one more try.
// Regression: work runs early; two rooms, two interviewers or two reminders; a call that no worker took counts as ready; work interrupted by a
// stopped runner is lost; a room is prepared for someone who withdrew,
// was deleted or has no resume; a failed room loses the plan just paid for; a late reminder still says
// "10 minutes"; joining replaces the prepared room or moves the booked end.
// New; closest tests/email/confirmation.test.ts owns when the jobs are due, tests/interviews/admission.test.ts who
// may join. Real HTTP, Postgres, storage, LiveKit and interviewer worker; the planner,
// the mail service, speech and the models are stand-ins.
type Waiting = { room: string; sessionId: string; firstName: string; topics: string[]; endAt: string; listening: boolean; said: number };
// The real interviewer worker process, with stand-in speech and models.
async function interviewer(env: Record<string, string>) {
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
  return { calls, stop, takes: async (count: number) => { await until(() => calls.length >= count, `take call ${count}`); return calls[count - 1]; },
    speaks: async () => { await until(() => spoken().length > 0, 'speak'); return spoken()[0]; } };
}

// A candidate's connection with the pass the app gave out, open until it is stopped.
function connect({ url, roomToken }: { url: string; roomToken: string }) {
  const candidate = spawn('uv', ['run', '--frozen', 'python', '-c', `import asyncio, os
from livekit import rtc
async def main():
    room = rtc.Room()
    await room.connect(os.environ['ROOM_URL'], os.environ['ROOM_PASS'])
    await asyncio.sleep(120)
asyncio.run(main())`], { cwd: 'apps/agent', detached: true, stdio: 'ignore', env: { ...process.env, ROOM_URL: url, ROOM_PASS: roomToken } });
  return async () => { if (candidate.exitCode === null && candidate.signalCode === null) { process.kill(-candidate.pid!, 'SIGKILL'); await once(candidate, 'exit'); } };
}

test('Done when 4: the reminder and the room are ready before a booked start, once and only for a standing booking', async () => {
  const f = await interviewFixture();
  let worker: Awaited<ReturnType<typeof interviewer>> | undefined;
  try {
    const run = async (type: string) => { await f.holdRecordingJoins(); return f.job(type, await f.claim(type)); };
    const nothing = async (type: string) => assert.rejects(f.claim(type), /Expected queued job/);
    // LiveKit answers with an error when it is asked for the calls of a room that does not exist.
    const calls = async (id: string) => await f.rooms(id) ? (await f.livekit.dispatches.listDispatch(`int-${id}`)).filter(item => item.agentName === 'interviewer') : [];
    const plans = async (id: string) => (await f.query('SELECT count(*)::int AS n FROM roles."InterviewPlan" WHERE "sessionId"=$1', [id]))[0].n;
    const mails = (email: string) => f.mail.sent.filter((item: { to: string[]; subject: string }) => item.to[0] === email && item.subject.startsWith('Starts in'));
    // A runner that stopped in the middle: its claim runs out and the queue gives the same job to the next one.
    const interrupted = async (type: string) => {
      const lost = await f.claim(type);
      await f.query(`UPDATE jobs."Job" SET "claimExpiresAtUtc"=now()-interval '1 second' WHERE id=$1`, [lost.id]);
      const again = await f.claim(type); assert.equal(again.id, lost.id); assert.notEqual(again.claimToken, lost.claimToken);
      assert.equal((await f.job(type, lost)).status, 409);
      return again;
    };
    const minuteLater = async (id: string) => { await f.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='warm_start' AND "jobStatus"='pending' AND payload->>'sessionId'=$1`, [id]); return run('warm_start'); };
    const ready = async (name: string, pick: number) => {
      const who = await f.book(name, pick);
      assert.equal((await who.agree()).status, 200); assert.equal((await who.send()).status, 200);
      return who;
    };

    // The planner answers with something unusable until the queue gives up. Only the waits between tries are skipped.
    const giveUp = async () => {
      f.model.malformed = true;
      for (let tries = 1; tries <= 5; tries++) {
        const failing = await f.claim('build_plan');
        assert.equal((await f.job('build_plan', failing)).status, 503); assert.equal((await f.job('fail', failing)).status, 200);
        await f.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1 AND "jobStatus"='pending'`, [failing.id]);
      }
    };

    // Eleven minutes to go: nothing is due. Ten: the reminder. Five: the room.
    const meera = await ready('Meera', 0);
    assert.equal((await run('build_plan')).status, 200);
    await f.startIn(meera.sessionId, 11); await nothing('send_reminder');
    await f.startIn(meera.sessionId, 9.9);
    const remind = await interrupted('send_reminder');
    assert.equal((await f.job('send_reminder', remind)).status, 200); assert.equal((await f.job('send_reminder', remind)).status, 200);
    const [reminder, ...copies] = mails(meera.email);
    assert.equal(copies.length, 0); assert.match(reminder.text, /interview for /);
    assert.match(reminder.subject, /^Starts in 10 minutes: /); assert.match(reminder.text, /India Standard Time/); assert.ok(reminder.text.includes(meera.token));
    await nothing('warm_start');
    const start = await f.startIn(meera.sessionId, 4.9);
    worker = await interviewer(f.livekit.env);
    const warm = await interrupted('warm_start');
    assert.equal((await f.job('warm_start', warm)).status, 200); assert.equal((await f.job('warm_start', warm)).status, 200);
    const [call, ...more] = await calls(meera.sessionId), sent = JSON.parse(call.metadata);
    assert.equal(more.length, 0);
    assert.deepEqual([sent.startAt, sent.endAt, sent.plan, sent.sessionId], [start.toISOString(), new Date(start.getTime() + 900_000).toISOString(), interviewPlan, meera.sessionId]);
    // The worker took exactly this call: this candidate, plan and end. It neither listens nor speaks yet.
    const taken = await worker.takes(1);
    assert.deepEqual({ ...taken, endAt: new Date(taken.endAt).toISOString() }, { room: `int-${meera.sessionId}`, sessionId: meera.sessionId, firstName: 'Meera',
      topics: interviewPlan.topics.map(topic => topic.openingQuestion), endAt: sent.endAt, listening: false, said: 0 });
    // Four minutes to go: it is in the room, so nobody is called again.
    await nothing('warm_start'); assert.equal((await minuteLater(meera.sessionId)).status, 200); await nothing('warm_start');
    assert.deepEqual([worker.calls.length, (await calls(meera.sessionId)).map(item => item.id)], [1, [call.id]]);
    // The room waits; the interview has not started.
    assert.equal((await f.session(meera.sessionId)).status, 'Not started');
    const join = () => f.candidate(meera, 'session', { action: 'join' });
    assert.equal((await join()).status, 409);
    await f.startIn(meera.sessionId, -0.1);
    const joined = await join(); assert.equal(joined.status, 200, await joined.clone().text());
    // Joining uses the prepared room: the same call, the end it was given.
    const pass = (await joined.json()).data;
    assert.equal(pass.endAtUtc, sent.endAt);
    assert.deepEqual((await calls(meera.sessionId)).map(item => item.id), [call.id]);
    assert.equal((await f.session(meera.sessionId)).status, 'In progress');
    // The candidate enters with that pass, and the interviewer that was waiting starts with them.
    const leave = connect(pass);
    try {
      const first = await worker.speaks();
      assert.deepEqual([first.to, first.listening], [[`cand-${meera.candidateId}`], true]); assert.match(first.text, /^Hello Meera,/);
    } finally { await leave(); }
    await worker.stop();

    // No plan yet: one more try, then the room. LiveKit down in between keeps the plan and is tried again.
    const arjun = await ready('Arjun', 3); await giveUp();
    f.model.malformed = false; await f.startIn(arjun.sessionId, 4.9);
    assert.equal((await run('warm_start')).status, 200);
    assert.deepEqual([await plans(arjun.sessionId), (await calls(arjun.sessionId)).length], [1, 0]);
    await f.restart({ ...f.livekit.env, LIVEKIT_URL: 'ws://127.0.0.1:9' });
    const down = await f.claim('warm_start'); assert.equal((await f.job('warm_start', down)).status, 502); assert.equal((await f.job('fail', down)).status, 200);
    assert.equal(await plans(arjun.sessionId), 1);
    await f.restart(f.livekit.env); await f.query('UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1', [down.id]);
    assert.equal((await run('warm_start')).status, 200); assert.equal((await calls(arjun.sessionId)).length, 1);
    // No worker is running, so LiveKit took the call but nobody came. Two more calls, each in place of the last; then it stops.
    const seen = new Set([(await calls(arjun.sessionId))[0].id]);
    for (let more = 1; more <= 2; more++) { assert.equal((await minuteLater(arjun.sessionId)).status, 200); const [next, ...others] = await calls(arjun.sessionId); assert.equal(others.length, 0); seen.add(next.id); }
    assert.equal(seen.size, 3);
    assert.equal((await minuteLater(arjun.sessionId)).status, 200); await nothing('warm_start');
    assert.ok(seen.has((await calls(arjun.sessionId))[0].id));
    // Joining does not lead into a room without an interviewer: it makes a new call.
    await f.startIn(arjun.sessionId, -0.1); assert.equal((await f.candidate(arjun, 'session', { action: 'join' })).status, 200);
    const [fresh, ...rest] = await calls(arjun.sessionId); assert.ok(!seen.has(fresh.id)); assert.equal(rest.length, 0);

    // The last try fails too: no room, no second last try, and joining says it is not ready.
    const chen = await ready('Chen', 6); await giveUp();
    await f.startIn(chen.sessionId, 4.9); const before = f.model.calls;
    assert.equal((await run('warm_start')).status, 200); await nothing('warm_start');
    assert.ok(f.model.calls - before <= 2); assert.equal((await calls(chen.sessionId)).length, 0);
    f.model.malformed = false; await f.startIn(chen.sessionId, -0.1);
    assert.equal((await f.candidate(chen, 'session', { action: 'join' })).status, 503);

    // Withdrawn, no resume, deleted: no room for any of them. A reminder that is due after the start is not sent.
    const dev = await ready('Dev', 9); assert.equal((await run('build_plan')).status, 200);
    assert.equal((await fetch(`${f.baseURL}/api/v1/candidate/consent`, { method: 'POST', headers: { Origin: f.baseURL, Cookie: dev.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refuse', token: dev.token, sessionId: dev.sessionId }) })).status, 200);
    const esha = await f.book('Esha', 12); assert.equal((await esha.agree()).status, 200);
    for (const who of [dev, esha]) { await f.startIn(who.sessionId, 4.9); assert.equal((await run('warm_start')).status, 200); assert.equal(await f.rooms(who.sessionId), 0); }
    // Deleted by the owner with both jobs already due: they run before the deletion job does, and do nothing.
    const farah = await ready('Farah', 21); assert.equal((await run('build_plan')).status, 200); await f.startIn(farah.sessionId, 4.9);
    assert.equal((await fetch(`${f.baseURL}/api/v1/admin/privacy/deletions`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ candidateId: farah.candidateId, confirm: 'delete' }) })).status, 200);
    assert.equal((await run('warm_start')).status, 200); await nothing('send_reminder');
    assert.deepEqual([mails(farah.email).length, await f.rooms(farah.sessionId)], [0, 0]);
    const gita = await f.book('Gita', 15); await f.startIn(gita.sessionId, -1);
    assert.equal((await run('send_reminder')).status, 200); assert.equal(mails(gita.email).length, 0);
    // A runner that was down says how long is really left.
    const late = await f.book('Hari', 18); await f.startIn(late.sessionId, 3);
    assert.equal((await run('send_reminder')).status, 200); assert.match(mails(late.email)[0].subject, /^Starts in 3 minutes: /);
  } finally { await worker?.stop(); await f.stop(); }
});
