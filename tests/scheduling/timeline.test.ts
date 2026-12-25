import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { interviewFixture } from '../interviews/started-interview';
import { interviewPlan } from '../plans/fixture';

// Contract (Scheduling, Done when 4): the worker sends the reminder 10 minutes before a booked start and,
// 5 minutes before, opens one room with one call for the interviewer that carries the saved plan and the
// booked start and end. Nothing runs early. A missing plan gets one more try.
// Regression: work runs early; two rooms or two interviewers; a room is prepared for someone who withdrew,
// was deleted or has no resume; a failed room loses the plan just paid for; a late reminder still says
// "10 minutes"; joining replaces the prepared room or moves the booked end.
// New; closest tests/email/confirmation.test.ts owns when the jobs are due, tests/interviews/admission.test.ts who
// may join. Real HTTP, Postgres, storage and LiveKit; the planner and the mail service are stand-ins.
test('Done when 4: the reminder and the room are ready before a booked start, once and only for a standing booking', async () => {
  const f = await interviewFixture();
  try {
    const run = async (type: string) => { await f.holdRecordingJoins(); return f.job(type, await f.claim(type)); };
    const nothing = async (type: string) => assert.rejects(f.claim(type), /Expected queued job/);
    // LiveKit answers with an error when it is asked for the calls of a room that does not exist.
    const calls = async (id: string) => await f.rooms(id) ? (await f.livekit.dispatches.listDispatch(`int-${id}`)).filter(item => item.agentName === 'interviewer') : [];
    const plans = async (id: string) => (await f.query('SELECT count(*)::int AS n FROM roles."InterviewPlan" WHERE "sessionId"=$1', [id]))[0].n;
    const mails = (email: string) => f.mail.sent.filter((item: { to: string[]; subject: string }) => item.to[0] === email && item.subject.startsWith('Starts in'));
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
    assert.equal((await run('send_reminder')).status, 200);
    const [reminder] = mails(meera.email);
    assert.match(reminder.subject, /^Starts in 10 minutes: /); assert.match(reminder.text, /India Standard Time/); assert.ok(reminder.text.includes(meera.token));
    await nothing('warm_start');
    const start = await f.startIn(meera.sessionId, 4.9), warm = await f.claim('warm_start');
    assert.equal((await f.job('warm_start', warm)).status, 200); assert.equal((await f.job('warm_start', warm)).status, 200);
    // Run again after its claim ran out, it finds the room open and leaves it.
    await f.query(`UPDATE jobs."Job" SET "jobStatus"='pending',"claimToken"=NULL,"claimExpiresAtUtc"=NULL,"dueAtUtc"=now() WHERE id=$1`, [warm.id]);
    assert.equal((await run('warm_start')).status, 200);
    const [call, ...more] = await calls(meera.sessionId), sent = JSON.parse(call.metadata);
    assert.equal(more.length, 0);
    assert.deepEqual([sent.startAt, sent.endAt, sent.plan, sent.sessionId], [start.toISOString(), new Date(start.getTime() + 900_000).toISOString(), interviewPlan, meera.sessionId]);
    // The interviewer's own check accepts exactly what was sent.
    execFileSync('uv', ['run', '--frozen', '--directory', 'apps/agent', 'python', '-c', 'import json,sys; from interviewer.contracts import validate; validate("dispatch", json.load(sys.stdin))'],
      { input: call.metadata, stdio: ['pipe', 'pipe', 'pipe'] });
    // The room waits; the interview has not started.
    assert.equal((await f.session(meera.sessionId)).status, 'Not started');
    const join = () => f.candidate(meera, 'session', { action: 'join' });
    assert.equal((await join()).status, 409);
    await f.startIn(meera.sessionId, -0.1);
    const joined = await join(); assert.equal(joined.status, 200, await joined.clone().text());
    // Joining uses the prepared room: the same call, the end it was given.
    assert.equal((await joined.json()).data.endAtUtc, sent.endAt);
    assert.deepEqual((await calls(meera.sessionId)).map(item => item.id), [call.id]);
    assert.equal((await f.session(meera.sessionId)).status, 'In progress');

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
  } finally { await f.stop(); }
});
