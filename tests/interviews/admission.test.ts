import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { TokenVerifier } from 'livekit-server-sdk';
import { livekitServer } from '../../e2e/fixtures/livekit';
import { startIn } from '../../e2e/fixtures/start-in';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan, rubric } from '../plans/fixture';

// Contract: only an admitted, consented candidate with an approved rubric and a built plan starts
// one interview; the dispatch matches the pinned schema and the pass opens one room for one identity.
// Regression: capture without consent, two agents for one invitation, a reusable or wide room pass,
// a booked candidate who cannot upload, or who gets a full new length by joining late,
// the agent token or plan leaking to the browser, or a failed start that leaves the session stuck.
// New; closest consent.test.ts ends at the capture gate and interview-plan.test.ts at the stored plan.
// Real HTTP, Postgres, storage and LiveKit; only the planner is a fake. No production seam.
test('an interview starts once per invitation, with a scoped room pass and a contract dispatch', async () => {
  const livekit = await livekitServer();
  let fixture: Awaited<ReturnType<typeof planningFixture>> | undefined;
  try {
    fixture = await planningFixture(interviewPlan);
    await fixture.restart(livekit.env);
    const query = async (sql: string, values: unknown[] = []) => (await fixture!.database.query(sql, values)).rows;
    const session = async (id: string) => (await query('SELECT * FROM candidates."InterviewSession" WHERE id=$1', [id]))[0];
    const interviews = async (id: string) => query('SELECT * FROM interviews."Interview" WHERE "sessionId"=$1', [id]);
    const rooms = async (id: string) => (await livekit.rooms.listRooms([`int-${id}`])).length;
    const dispatches = async (id: string) => (await livekit.dispatches.listDispatch(`int-${id}`)).filter(item => item.agentName === 'interviewer');
    const call = (body: Record<string, unknown>, cookie: string, origin = fixture!.baseURL) => fetch(fixture!.baseURL + '/api/v1/candidate/session', {
      method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const join = (who: { token: string; cookie: string }) => call({ action: 'join', token: who.token }, who.cookie);
    const refused = async (who: { token: string; cookie: string; sessionId: string }, status: number, message: RegExp) => {
      const response = await join(who), body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      assert.match(body.error.message, message);
      assert.equal(body.data, null);
      assert.deepEqual(await interviews(who.sessionId), []);
      assert.equal((await session(who.sessionId)).status, 'Not started');
    };
    const buildPlan = async () => assert.equal((await fixture!.job('build_plan', await fixture!.claim('build_plan'))).status, 200);
    const consent = (who: { token: string; cookie: string }, body: Record<string, unknown>) => fetch(fixture!.baseURL + '/api/v1/candidate/consent', {
      method: 'POST', headers: { Cookie: who.cookie, Origin: fixture!.baseURL, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: who.token, ...body }) });

    const first = await fixture.upload();
    await refused(first, 503, /still being prepared/);
    assert.equal(await rooms(first.sessionId), 0);
    await buildPlan();

    assert.equal((await join({ ...first, cookie: '' })).status, 403);
    assert.equal((await call({ action: 'join', token: first.token }, first.cookie, 'https://elsewhere.example')).status, 403);
    assert.equal((await consent(first, { action: 'refuse', sessionId: first.sessionId })).status, 200);
    await refused(first, 403, /consent/i);
    const { disclosure } = await (await consent(first, { action: 'open' })).json().then(result => result.data);
    assert.equal((await consent(first, { action: 'accept', sessionId: first.sessionId, version: disclosure.version, recording: true, processing: true })).status, 200);

    const [approval] = await query('SELECT id, "approvedAtUtc", "approvedByAccountId" FROM roles."RoleRubricVersion"');
    await query('UPDATE roles."RoleRubricVersion" SET "approvedAtUtc"=NULL, "approvedByAccountId"=NULL');
    await refused(first, 409, /not approved/);
    await query('UPDATE roles."RoleRubricVersion" SET "approvedAtUtc"=$1, "approvedByAccountId"=$2', [approval.approvedAtUtc, approval.approvedByAccountId]);
    assert.equal(await rooms(first.sessionId), 0);

    // A start that cannot reach LiveKit saves nothing, so the candidate can simply try again.
    await fixture.restart({ ...livekit.env, LIVEKIT_URL: 'ws://127.0.0.1:9' });
    await refused(first, 502, /Try again/);
    await fixture.restart(livekit.env);

    // A link that would run out mid-interview must last until it ends, or a dropped candidate is locked out.
    const invite = async (change: string) => (await query(`UPDATE candidates."Invitation" SET ${change}
      WHERE "candidateId"=$1 AND "revokedAtUtc" IS NULL RETURNING "expiresAtUtc"`, [first.candidateId]))[0].expiresAtUtc as Date;
    await invite(`"expiresAtUtc"=now()+interval '5 minutes'`);

    // Two tabs starting at once share one session, one dispatch and one deadline.
    const before = Date.now();
    const both = await Promise.all([join(first), join(first)]);
    const texts = await Promise.all(both.map(response => response.text()));
    assert.deepEqual(both.map(response => response.status), [200, 200], texts.join('\n'));
    const [one, two] = texts.map(text => JSON.parse(text).data);
    const again = (await (await join(first)).json()).data;
    for (const other of [two, again]) assert.deepEqual([other.sessionId, other.endAtUtc], [one.sessionId, one.endAtUtc]);
    assert.equal(one.sessionId, first.sessionId);
    assert.equal((await invite(`"expiresAtUtc"="expiresAtUtc"`)).toISOString(), one.endAtUtc);
    // The browser's own access must last as long, or it forgets the candidate when the old link date passes.
    const kept = /Expires=([^;]+)/i.exec((await join(first)).headers.get('set-cookie') ?? '')?.[1] ?? '';
    assert.ok(Date.parse(kept) > Date.parse(one.endAtUtc) - 1000, `browser access ends ${kept || 'at the old date'}`);
    assert.ok(Date.parse(one.endAtUtc) >= before + 900_000 && Date.parse(one.endAtUtc) <= Date.now() + 900_000);
    assert.deepEqual(one.sectionMinutes, rubric.sectionMinutes);
    const sent = await dispatches(first.sessionId);
    assert.equal(sent.length, 1);
    assert.equal(await rooms(first.sessionId), 1);

    const dispatch = JSON.parse(sent[0].metadata);
    execFileSync('uv', ['run', '--frozen', '--directory', 'apps/agent', 'python', '-c',
      'import json,sys; from interviewer.contracts import validate; validate("dispatch", json.load(sys.stdin))'],
      { input: sent[0].metadata, stdio: ['pipe', 'pipe', 'pipe'] });
    const [plan] = await query('SELECT plan, "plannerModel", "promptHash" FROM roles."InterviewPlan" WHERE "sessionId"=$1', [first.sessionId]);
    assert.deepEqual(dispatch.plan, plan.plan);
    assert.deepEqual(dispatch.rubric, rubric);
    assert.equal(dispatch.endAt, one.endAtUtc);
    assert.equal(dispatch.profile, 'dev');
    assert.equal(dispatch.modelVersions.planner, plan.plannerModel);
    assert.equal(dispatch.promptVersions.planner, plan.promptHash);
    // Extend this HTTP dispatch owner: deleting role prompts must not break admission,
    // and the only live reply prompt hash must identify the file the worker reads.
    // Old coverage checked only the planner hash; no new production seam is needed.
    assert.equal(dispatch.promptVersions.talker, createHash('sha256').update(
      readFileSync('apps/agent/interviewer/prompts/talker.md')).digest('hex'));
    assert.equal(dispatch.promptVersions.judge, undefined);
    assert.equal(dispatch.promptVersions.frontier, undefined);
    assert.equal(dispatch.consent.version, disclosure.version);
    assert.ok(dispatch.consent.acceptedAtUtc);

    // Only the dispatch carries the agent token; the database keeps its hash.
    const [saved] = await interviews(first.sessionId);
    assert.equal(saved.agentTokenHash, createHash('sha256').update(dispatch.agentToken).digest('hex'));
    assert.equal(saved.endAtUtc.toISOString(), one.endAtUtc);
    for (const table of ['interviews."Interview"', 'candidates."InterviewSession"', 'candidates."CandidateHistory"', 'jobs."Job"'])
      assert.ok(!JSON.stringify(await query(`SELECT * FROM ${table}`)).includes(dispatch.agentToken), table);
    for (const text of [...texts, (await livekit.rooms.listRooms([`int-${first.sessionId}`]))[0].metadata]) {
      assert.ok(!text.includes(dispatch.agentToken));
      assert.ok(!text.includes(interviewPlan.topics[0].openingQuestion));
    }
    assert.ok(!livekit.logs().includes(dispatch.agentToken), 'LiveKit must not log the dispatch metadata');
    assert.equal((await session(first.sessionId)).status, 'In progress');
    assert.ok((await session(first.sessionId)).startedAtUtc);

    const claims = await new TokenVerifier(livekit.key, livekit.secret).verify(one.roomToken);
    assert.equal(claims.sub, `cand-${first.candidateId}`);
    assert.deepEqual(claims.video, { roomJoin: true, room: `int-${first.sessionId}`, canPublish: true,
      canPublishSources: ['camera', 'microphone'], canSubscribe: true, canPublishData: true, canUpdateOwnMetadata: false });
    const { exp, nbf } = JSON.parse(Buffer.from(one.roomToken.split('.')[1], 'base64url').toString());
    assert.ok(exp - nbf <= 600);
    assert.equal(one.url, livekit.env.LIVEKIT_URL);

    // A room that LiveKit lost (a restart), or one with no call for the interviewer, is opened again
    // for the same interview and deadline, with a new agent token.
    const room = `int-${first.sessionId}`;
    let token = dispatch.agentToken as string;
    for (const lose of [() => livekit.rooms.deleteRoom(room), async () => livekit.dispatches.deleteDispatch((await dispatches(first.sessionId))[0].id, room)]) {
      await lose();
      const back = await join(first);
      assert.equal(back.status, 200, await back.clone().text());
      assert.equal((await back.json()).data.endAtUtc, one.endAtUtc);
      assert.equal(await rooms(first.sessionId), 1);
      const [fresh, extra] = await dispatches(first.sessionId);
      assert.equal(extra, undefined);
      const sentAgain = JSON.parse(fresh.metadata);
      assert.notEqual(sentAgain.agentToken, token);
      token = sentAgain.agentToken;
      assert.equal(sentAgain.endAt, one.endAtUtc);
      assert.equal((await interviews(first.sessionId))[0].agentTokenHash, createHash('sha256').update(token).digest('hex'));
    }

    // LiveKit out of reach is not a lost room, and nothing may look finished while the room is open.
    await fixture.restart({ ...livekit.env, LIVEKIT_URL: 'ws://127.0.0.1:9' });
    const unreachable = await join(first);
    assert.equal(unreachable.status, 502);
    assert.equal((await call({ action: 'leave', token: first.token, sessionId: first.sessionId }, first.cookie)).status, 502);
    assert.equal((await session(first.sessionId)).status, 'In progress');
    const withdraw = () => consent(first, { action: 'refuse', sessionId: first.sessionId });
    const accept = async () => assert.equal((await consent(first, { action: 'accept', sessionId: first.sessionId, version: disclosure.version, recording: true, processing: true })).status, 200);
    const closeJobs = () => query(`SELECT "jobStatus", "dueAtUtc" > now() AS later FROM jobs."Job" WHERE type='close_room' AND "jobStatus"<>'completed'`);
    const closeRoom = async () => {
      await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='close_room' AND "jobStatus"='pending'`);
      const response = await fixture!.job('close_room', await fixture!.claim('close_room'));
      assert.equal(response.status, 200, await response.clone().text());
    };

    // Contract change: a withdrawal LiveKit cannot take is accepted, not refused with 502, and the
    // server keeps closing the room itself. Nothing depends on the candidate choosing again.
    assert.equal((await withdraw()).status, 200);
    assert.deepEqual(await closeJobs(), [{ jobStatus: 'pending', later: false }]);
    // Past the deadline and far past the usual five attempts, a failed close still leaves a retry.
    // A participant already connected would otherwise stay in the room.
    const receipt = await fixture.claim('close_room');
    const [{ endAtUtc }] = await interviews(first.sessionId);
    await query(`UPDATE interviews."Interview" SET "endAtUtc"=now()-interval '1 minute' WHERE "sessionId"=$1`, [first.sessionId]);
    await query(`UPDATE jobs."Job" SET attempts=10 WHERE id=$1`, [receipt.id]);
    assert.equal((await fixture.job('close_room', receipt)).status, 502);
    assert.equal((await fixture.job('fail', receipt)).status, 200);
    assert.deepEqual(await closeJobs(), [{ jobStatus: 'pending', later: true }], 'still out of reach: tried again later');
    const [{ seconds }] = await query(`SELECT extract(epoch FROM "dueAtUtc"-now())::float AS seconds FROM jobs."Job" WHERE id=$1`, [receipt.id]);
    assert.ok(seconds > 0 && seconds <= 300, `retry in ${seconds} seconds`);
    // An outage of days still gets a retry time.
    await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1`, [receipt.id]);
    const late = await fixture.claim('close_room');
    await query(`UPDATE jobs."Job" SET attempts=2000 WHERE id=$1`, [receipt.id]);
    assert.equal((await fixture.job('fail', late)).status, 200);
    // A runner that stops mid-job leaves a lease that runs out. That is picked up again too.
    await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1`, [receipt.id]);
    await fixture.claim('close_room');
    await query(`UPDATE jobs."Job" SET "claimExpiresAtUtc"=now() WHERE id=$1`, [receipt.id]);
    await fixture.restart(livekit.env);
    assert.equal(await rooms(first.sessionId), 1);
    await closeRoom();
    assert.equal(await rooms(first.sessionId), 0);
    assert.deepEqual(await closeJobs(), []);
    await query(`UPDATE interviews."Interview" SET "endAtUtc"=$1 WHERE "sessionId"=$2`, [endAtUtc, first.sessionId]);
    await accept();
    assert.equal((await join(first)).status, 200);
    token = JSON.parse((await dispatches(first.sessionId))[0].metadata).agentToken;
    assert.equal((await interviews(first.sessionId))[0].agentTokenHash, createHash('sha256').update(token).digest('hex'));

    // Withdrawn consent closes the room at once, so the pass already issued opens nothing.
    assert.equal(await rooms(first.sessionId), 1);
    assert.equal((await withdraw()).status, 200);
    assert.equal(await rooms(first.sessionId), 0);
    assert.equal((await join(first)).status, 403);
    assert.equal(await rooms(first.sessionId), 0);
    await accept();
    assert.equal((await join(first)).status, 200);
    // The job left by that withdrawal must not close the room the candidate is back in.
    await closeRoom();
    assert.equal(await rooms(first.sessionId), 1);

    // Stopping ends the session for good and closes the empty room.
    const stranger = await fixture.upload();
    assert.equal((await call({ action: 'leave', token: first.token, sessionId: first.sessionId }, stranger.cookie)).status, 403);
    assert.equal((await call({ action: 'leave', token: first.token, sessionId: stranger.sessionId }, first.cookie)).status, 403);
    assert.equal((await session(first.sessionId)).status, 'In progress');
    for (let repeat = 0; repeat < 2; repeat++)
      assert.equal((await call({ action: 'leave', token: first.token, sessionId: first.sessionId }, first.cookie)).status, 200);
    const left = await session(first.sessionId);
    assert.equal(left.status, 'Left');
    assert.ok(left.endedAtUtc);
    assert.equal(await rooms(first.sessionId), 0);
    const ended = await join(first);
    assert.equal(ended.status, 410);
    assert.match((await ended.json()).error.message, /has ended/);
    assert.equal(await rooms(first.sessionId), 0);
    await buildPlan(); // The other candidate's queued plan, so the next claim is the new attempt.

    // A new link for the same person is a new attempt; the earlier one stays.
    const next = await fixture.upload(undefined, first.candidateId);
    assert.notEqual(next.sessionId, first.sessionId);
    await buildPlan();
    const second = (await (await join(next)).json()).data;
    assert.equal(second.sessionId, next.sessionId);
    assert.equal((await dispatches(next.sessionId)).length, 1);
    assert.equal((await session(first.sessionId)).status, 'Left');
    assert.equal((await interviews(first.sessionId)).length, 1);
    assert.equal((await new TokenVerifier(livekit.key, livekit.secret).verify(second.roomToken)).video?.room, `int-${next.sessionId}`);

    // Someone who booked from their email agrees, uploads and joins like the others. Three minutes late,
    // they still end at the booked end. Moving the booking close to now is the one step the app has no way to do.
    const email = 'booked@example.test';
    assert.equal((await fetch(`${fixture.baseURL}/api/v1/roles/${fixture.role}/candidates`, { method: 'POST', headers: fixture.owner(), body: JSON.stringify({ name: 'Asha Rao', email }) })).status, 201);
    assert.equal((await fixture.job('send_invite', await fixture.claim('send_invite'))).status, 200);
    const emailed = new URL(fixture.mail.link(email)).pathname.split('/').at(-1)!;
    const { starts } = (await (await fetch(`${fixture.baseURL}/api/v1/candidate/slots?token=${emailed}`)).json()).data;
    const reserved = await fetch(`${fixture.baseURL}/api/v1/candidate/booking`, { method: 'POST', headers: { Origin: fixture.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ token: emailed, start: starts[0], timeZone: 'Asia/Kolkata' }) });
    assert.equal(reserved.status, 201, await reserved.clone().text());
    const booked = await fixture.admit(emailed);
    await buildPlan();
    await refused(booked, 409, /has not started yet/);
    const began = await startIn(fixture.database, booked.sessionId, -3), joinedLate = await join(booked);
    assert.equal(joinedLate.status, 200, await joinedLate.clone().text());
    const bookedEnd = new Date(began.getTime() + 900_000).toISOString();
    assert.equal((await joinedLate.json()).data.endAtUtc, bookedEnd);
    assert.equal(JSON.parse((await dispatches(booked.sessionId))[0].metadata).endAt, bookedEnd);
  } finally { await fixture?.stop(); livekit.dispose(); }
});
