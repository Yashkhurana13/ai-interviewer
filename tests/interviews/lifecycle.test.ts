import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path, resolve } from 'node:path';
import { test } from 'node:test';
import { interviewFixture } from './started-interview';

// Contract: every interview ends with exactly one of Completed, Left, Dropped, Stopped, Failed or
// Missed; no room pass is given after the booked end; the closing answers are saved for the
// browser that took the interview.
// Regression: an interview left "In progress" for ever when the interviewer dies, a room left open,
// a candidate's own Stop overwritten, a transcript lost because the watchdog ran first, a pass
// issued after time is up, a transcript kept past the retention period, or a closing answer saved
// for someone else's interview.
// New; closest admission.test.ts covers the start and the candidate's Stop only.
test('each way an interview can end stores its one end status', async () => {
  const fixture = await interviewFixture();
  try {
    const status = async (id: string) => (await fixture.session(id)).status;
    const run = async (kind: string) => { await fixture.holdRecordingJoins(); assert.equal((await fixture.job(kind, await fixture.claim(kind))).status, 200); };

    // What the interviewer reports is what is stored. Left here is a candidate who said stop without pressing the button.
    for (const [endStatus, endedReason] of [['Completed', 'time_up'], ['Dropped', 'candidate_dropped'], ['Stopped', 'abuse'], ['Left', 'candidate_ended']]) {
      const who = await fixture.start();
      assert.equal((await fixture.push(who.sessionId, who.agentToken, fixture.body(who.sessionId, { endStatus, endedReason }))).status, 200);
      assert.equal(await status(who.sessionId), endStatus);
    }

    // The candidate pressed Stop while the interviewer was finishing: Left is stored at once, and the
    // transcript that arrives with another status is kept under that one status.
    const left = await fixture.start();
    assert.equal((await fixture.candidate(left, 'session', { action: 'leave', sessionId: left.sessionId })).status, 200);
    assert.equal(await status(left.sessionId), 'Left');
    assert.equal((await fixture.push(left.sessionId, left.agentToken, fixture.body(left.sessionId, { endStatus: 'Completed', endedReason: 'time_up' }))).status, 200);
    assert.equal(await status(left.sessionId), 'Left');
    const kept = await fixture.result(left.sessionId);
    assert.deepEqual([kept.endStatus, kept.endedReason, kept.transcript.length], ['Left', 'candidate_ended', 1]);

    // No pass after the booked end, and no end push: the watchdog marks it Failed and closes the room.
    const silent = await fixture.start();
    const [watchdog] = await fixture.query(`SELECT "dueAtUtc" FROM jobs."Job" WHERE "idempotencyKey"=$1`, [`end_watchdog:${silent.sessionId}`]);
    assert.equal(watchdog.dueAtUtc.getTime(), Date.parse(silent.endAtUtc) + 300_000);
    await fixture.query(`UPDATE interviews."Interview" SET "endAtUtc"=now()-interval '6 minutes' WHERE "sessionId"=$1`, [silent.sessionId]);
    const late = await fixture.candidate(silent, 'session', { action: 'join' });
    assert.equal(late.status, 410);
    assert.equal((await late.json()).data, null);
    assert.equal(await status(silent.sessionId), 'In progress');
    assert.equal(await fixture.rooms(silent.sessionId), 1);
    // Time is up, so the candidate is shown the closing screen and not sent back to a room that refuses them.
    const page = (who: { token: string; cookie?: string }) => fetch(`${fixture.baseURL}/i/${who.token}/done`, { headers: who.cookie ? { Cookie: who.cookie } : {} }).then(response => response.text());
    const over = await page(silent);
    assert.match(over, /Thank you,/);
    assert.match(over, /Request deletion of my data/);
    assert.doesNotMatch(over, /Go back to the interview/);
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey"=$1`, [`end_watchdog:${silent.sessionId}`]);
    await run('end_watchdog');
    const failed = await fixture.session(silent.sessionId);
    assert.equal(failed.status, 'Failed');
    assert.ok(failed.endedAtUtc);
    assert.equal(await fixture.rooms(silent.sessionId), 0);
    assert.equal((await fixture.query(`SELECT 1 FROM jobs."Job" WHERE "idempotencyKey"=$1`, [`stitch_recording:${silent.sessionId}`])).length, 1);
    // A room server that cannot be reached does not lose the Failed status: it is saved, and the
    // room gets another try a minute later.
    const stuck = await fixture.start();
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey"=$1`, [`end_watchdog:${stuck.sessionId}`]);
    await fixture.restart({ ...fixture.livekit.env, LIVEKIT_URL: 'ws://127.0.0.1:9' });
    await run('end_watchdog');
    await fixture.restart(fixture.livekit.env);
    assert.equal(await status(stuck.sessionId), 'Failed');
    assert.equal(await fixture.rooms(stuck.sessionId), 1);
    const [again] = await fixture.query(`SELECT "dueAtUtc" FROM jobs."Job" WHERE "idempotencyKey" LIKE $1 AND "jobStatus"='pending'`, [`end_watchdog:${stuck.sessionId}:%`]);
    assert.ok(again.dueAtUtc > new Date());
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey" LIKE $1`, [`end_watchdog:${stuck.sessionId}:%`]);
    await run('end_watchdog');
    assert.equal(await fixture.rooms(stuck.sessionId), 0);
    assert.equal(await status(stuck.sessionId), 'Failed');

    // The transcript turned up after all (a slow retry): it is kept, and the interview is no longer Failed.
    assert.equal((await fixture.push(silent.sessionId, silent.agentToken, fixture.body(silent.sessionId, { endStatus: 'Dropped', endedReason: 'candidate_dropped' }))).status, 200);
    assert.equal(await status(silent.sessionId), 'Dropped');

    // The watchdog leaves a reported interview alone.
    const reported = await fixture.start();
    assert.equal((await fixture.push(reported.sessionId, reported.agentToken, fixture.body(reported.sessionId))).status, 200);
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now()-interval '1 second' WHERE "idempotencyKey"=$1`, [`end_watchdog:${reported.sessionId}`]);
    await run('end_watchdog');
    assert.equal(await status(reported.sessionId), 'Completed');

    // Never joined before the invitation ran out: Missed. One that can still join is untouched.
    const missed = await fixture.upload(), waiting = await fixture.upload();
    await fixture.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval '1 minute' WHERE "candidateId"=$1`, [missed.candidateId]);
    // The clock queues this job itself: once the last one is out of the way, the next claim creates it.
    await fixture.query(`DELETE FROM jobs."Job" WHERE type='no_show'`);
    await run('no_show');
    assert.equal(await status(missed.sessionId), 'Missed');
    assert.equal(await status(waiting.sessionId), 'Not started');
    assert.equal(await status(left.sessionId), 'Left');

    // After the retention period the transcript is deleted; a younger one stays.
    await fixture.query(`UPDATE interviews."InterviewResult" SET "endedAtUtc"=now()-interval '91 days', "startedAtUtc"=now()-interval '91 days',
      "createdAtUtc"=now()-interval '91 days' WHERE "sessionId"=$1`, [reported.sessionId]);
    await fixture.query(`INSERT INTO jobs."Job" (type, "idempotencyKey") VALUES ('retention_sweep', 'retention_sweep:next')`);
    await run('retention_sweep');
    assert.equal(await fixture.result(reported.sessionId), undefined);
    assert.ok(await fixture.result(left.sessionId));

    // Closing answers: optional, repeatable, and only from the browser that took the interview.
    const closing = (who: typeof left, body: Record<string, unknown>, cookie?: string) => fixture.candidate(who, 'closing', { sessionId: who.sessionId, ...body }, cookie);
    const feedback = async () => (await fixture.query('SELECT rating, "deletionRequestedAtUtc" FROM candidates."ClosingFeedback" WHERE "sessionId"=$1', [left.sessionId]))[0];
    assert.equal((await closing(left, { action: 'rate', rating: 4 }, reported.cookie)).status, 403);
    assert.equal((await closing(left, { action: 'rate', rating: 6 })).status, 400);
    assert.equal(await feedback(), undefined);
    assert.equal((await closing(left, { action: 'rate', rating: 4 })).status, 200);
    assert.equal((await closing(left, { action: 'delete' })).status, 200);
    const asked = await feedback();
    assert.equal(asked.rating, 4);
    assert.ok(asked.deletionRequestedAtUtc);
    assert.equal((await closing(left, { action: 'rate', rating: 2 })).status, 200);
    assert.equal((await closing(left, { action: 'delete' })).status, 200);
    assert.deepEqual(await feedback(), { rating: 2, deletionRequestedAtUtc: asked.deletionRequestedAtUtc });

    // After the invitation has run out the link opens nothing, in any browser: no answers are taken,
    // and the page only says where to write about the data.
    await fixture.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval '1 day' WHERE "candidateId"=$1`, [left.candidateId]);
    assert.equal((await fixture.candidate(left, 'session', { action: 'join' })).status, 403);
    assert.equal((await closing(left, { action: 'rate', rating: 5 })).status, 403);
    assert.equal((await feedback()).rating, 2);
    for (const who of [left, { token: left.token }]) {
      const expired = await page(who);
      assert.match(expired, /This page is unavailable/);
      assert.match(expired, new RegExp(`mailto:${fixture.env.OWNER_EMAIL}`));
      assert.doesNotMatch(expired, /Meera|deletion request/);
    }
  } finally { await fixture.stop(); }
});

// Contract (Scheduling, Done when 5): a booked interview ends at its booked end, however late the candidate
// joins, and a candidate who never joins is Missed at that end, with their prepared room closed.
// Regression: a late join gets a fresh full length; a missed booking stays open until its link expires; a
// missed interview becomes Failed, or gets a recording and a scorecard; the closing page is lost at the end.
// Extends the test above, which owns interviews without a booking.
test('a booked interview keeps its end for a late candidate and is Missed for one who never came', async () => {
  const f = await interviewFixture();
  try {
    const status = async (id: string) => (await f.session(id)).status;
    const run = async (type: string) => { await f.holdRecordingJoins(); assert.equal((await f.job(type, await f.claim(type))).status, 200); };
    const ready = async (name: string, pick: number) => {
      const who = await f.book(name, pick);
      assert.equal((await who.agree()).status, 200); assert.equal((await who.send()).status, 200); await run('build_plan');
      return who;
    };
    const join = (who: { token: string; cookie: string; sessionId: string; candidateId: string }) => f.candidate(who as never, 'session', { action: 'join' });

    // Ten of fifteen minutes late: five are left, and coming back does not add any.
    const late = await ready('Meera', 0), end = new Date((await f.startIn(late.sessionId, -10)).getTime() + 900_000).toISOString();
    for (let tries = 0; tries < 2; tries++) {
      const joined = await join(late); assert.equal(joined.status, 200, await joined.clone().text());
      assert.equal((await joined.json()).data.endAtUtc, end);
    }

    // The server's clock decides, exactly: refused a millisecond before the start and at the end, let in at the
    // start and a millisecond before the end. A length or an end sent along is refused, not used.
    const folder = mkdtempSync(path(tmpdir(), 'clock-')), file = path(folder, 'at');
    try {
      await f.restart({ ...f.livekit.env, CLOCK_AT: file, NODE_OPTIONS: `--require "${resolve('tests/interviews/clock-at.cjs')}"` });
      const joinAt = async (who: { token: string; cookie: string; sessionId: string }, at: number, extra = {}) => { writeFileSync(file, String(at)); return f.candidate(who as never, 'session', { action: 'join', ...extra }); };
      const punctual = await ready('Dev', 9), last = await ready('Esha', 12);
      const start = (await f.startIn(punctual.sessionId, 0.1)).getTime(), close = (await f.startIn(last.sessionId, -14.9)).getTime() + 900_000;
      assert.equal((await joinAt(punctual, start - 1)).status, 409); assert.equal(await status(punctual.sessionId), 'Not started');
      for (const extra of [{ durationSeconds: 2700 }, { endAtUtc: new Date(start + 2_700_000).toISOString() }]) assert.equal((await joinAt(punctual, start, extra)).status, 400);
      for (const [who, at, booked] of [[punctual, start, start + 900_000], [last, close - 1, close]] as const) {
        const joined = await joinAt(who, at); assert.equal(joined.status, 200, await joined.clone().text());
        assert.equal((await joined.json()).data.endAtUtc, new Date(booked).toISOString());
      }
      assert.equal((await joinAt(last, close)).status, 410);
    } finally { rmSync(folder, { recursive: true, force: true }); await f.restart(f.livekit.env); }

    // Nobody came. The room was ready; at the end the interview is Missed and the room is closed.
    const missed = await ready('Arjun', 3); await f.startIn(missed.sessionId, 4); await run('warm_start');
    assert.equal(await f.rooms(missed.sessionId), 1);
    await f.startIn(missed.sessionId, -15.1);
    assert.equal((await join(missed)).status, 410);
    await run('no_show');
    assert.deepEqual([await status(missed.sessionId), await f.rooms(missed.sessionId)], ['Missed', 0]);
    // The one who joined late is not touched by it, and the watchdog leaves a missed interview Missed.
    assert.equal(await status(late.sessionId), 'In progress');
    await f.startIn(missed.sessionId, -25); await run('end_watchdog');
    assert.equal(await status(missed.sessionId), 'Missed');
    assert.deepEqual(await f.query(`SELECT type FROM jobs."Job" WHERE type IN ('stitch_recording','score_interview') AND payload->>'sessionId'=$1`, [missed.sessionId]), []);
    // Their link still says what happened and takes a deletion request.
    const page = async (name: string) => (await fetch(`${f.baseURL}/i/${missed.token}/${name}`, { headers: { Cookie: missed.cookie } })).text();
    assert.match(await page('wait'), /This interview time has passed/);
    const options = await page('done');
    assert.match(options, /Request deletion of my data/); assert.doesNotMatch(options, /Thank you,|How natural/);

    // The room server is down at the end: Missed is saved anyway, and the watchdog closes the room later.
    const stuck = await ready('Chen', 6); await f.startIn(stuck.sessionId, 4); await run('warm_start'); await f.startIn(stuck.sessionId, -15.1);
    await f.restart({ ...f.livekit.env, LIVEKIT_URL: 'ws://127.0.0.1:9' }); await run('no_show'); await f.restart(f.livekit.env);
    assert.deepEqual([await status(stuck.sessionId), await f.rooms(stuck.sessionId)], ['Missed', 1]);
    await f.startIn(stuck.sessionId, -25); await run('end_watchdog');
    assert.equal(await f.rooms(stuck.sessionId), 0);
  } finally { await f.stop(); }
});
