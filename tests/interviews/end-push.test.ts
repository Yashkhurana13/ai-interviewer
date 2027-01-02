import assert from 'node:assert/strict';
import { test } from 'node:test';
import { interviewFixture } from './started-interview';

// Contract: the interviewer's one push at the end of a call is accepted only with that interview's
// token, only in the pinned format, and exactly once; the end is saved before the room closes.
// Regression: any caller storing a transcript, a stale or wrong token accepted, a repeated push
// overwriting evidence, a malformed transcript reaching scoring, words kept after consent was
// withdrawn, or a late join opening an ended interview again.
// New; closest admission.test.ts ends when the interview starts. Real HTTP, Postgres and LiveKit.
test('the end push is accepted once, with the interview token and the pinned format', async () => {
  const fixture = await interviewFixture();
  try {
    const first = await fixture.start(), id = first.sessionId, body = fixture.body(id);
    // Extend the persistence boundary: historical roles must survive the one-call
    // change. Rejecting old role names would prevent an older worker saving its call.
    // Existing equality below proves storage; earlier coverage sent empty usage.
    body.usage.push({ role: 'judge', provider: 'gemini', units: 10, usd: .001 },
      { role: 'frontier', provider: 'gemini', units: 20, usd: .002 });
    const refused = async (response: Response, status: number) => {
      assert.equal(response.status, status, await response.clone().text());
      assert.equal(await fixture.result(id), undefined);
      assert.equal((await fixture.session(id)).status, 'In progress');
    };
    await refused(await fixture.push(id, undefined, body), 401);
    await refused(await fixture.push(id, first.agentToken.slice(0, -1) + (first.agentToken.endsWith('A') ? 'B' : 'A'), body), 401);
    await refused(await fixture.push('not-an-id', first.agentToken, body), 401);
    // Another interview's token opens only its own interview.
    const other = await fixture.start();
    await refused(await fixture.push(id, other.agentToken, body), 401);
    for (const wrong of [{ ...body, score: 5 }, { ...body, sessionId: other.sessionId }, { ...body, endStatus: 'Missed' },
      { ...body, transcript: [{ ...body.transcript[0], text: '' }] }, 'not an object'])
      await refused(await fixture.push(id, first.agentToken, wrong), 400);
    // A body over the limit is refused without being stored, however it is sent.
    await refused(await fixture.push(id, first.agentToken, { ...body, events: [{ type: 'warning', at: body.endedAt, data: { text: 'x'.repeat(2_100_000) } }] }), 400);
    // The token stops working an hour after the booked end.
    await fixture.query(`UPDATE interviews."Interview" SET "endAtUtc"=now()-interval '61 minutes' WHERE "sessionId"=$1`, [id]);
    await refused(await fixture.push(id, first.agentToken, body), 401);
    await fixture.query(`UPDATE interviews."Interview" SET "endAtUtc"=now()-interval '59 minutes' WHERE "sessionId"=$1`, [id]);

    assert.equal(await fixture.rooms(id), 1);
    const accepted = await fixture.push(id, first.agentToken, body);
    assert.equal(accepted.status, 200, await accepted.clone().text());
    const saved = await fixture.result(id), session = await fixture.session(id);
    assert.deepEqual([saved.endStatus, saved.endedReason, saved.transcript, saved.topics, saved.events, saved.usage],
      [body.endStatus, body.endedReason, body.transcript, body.topics, body.events, body.usage]);
    assert.deepEqual([saved.startedAtUtc.toISOString(), saved.endedAtUtc.toISOString()], [new Date(body.startedAt).toISOString(), new Date(body.endedAt).toISOString()]);
    assert.deepEqual([session.status, session.endedAtUtc.toISOString()], ['Completed', new Date(body.endedAt).toISOString()]);
    assert.equal(await fixture.rooms(id), 0);
    assert.equal((await fixture.query(`SELECT 1 FROM jobs."Job" WHERE "idempotencyKey"=$1`, [`stitch_recording:${id}`])).length, 1);

    // A repeat is answered the same way and changes nothing, whatever it carries.
    const again = await fixture.push(id, first.agentToken, { ...body, endStatus: 'Stopped', endedReason: 'abuse', transcript: [] });
    assert.equal(again.status, 200);
    assert.deepEqual(await fixture.result(id), saved);
    assert.equal((await fixture.session(id)).status, 'Completed');
    // The end is on record, so joining again cannot open a new room.
    assert.equal((await fixture.candidate(first, 'session', { action: 'join' })).status, 410);
    assert.equal(await fixture.rooms(id), 0);

    // Consent withdrawn during the call: nothing more is kept, and the interviewer is told to drop its copy.
    const consent = await fetch(fixture.baseURL + '/api/v1/candidate/consent', { method: 'POST',
      headers: { Cookie: other.cookie, Origin: fixture.baseURL, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'refuse', token: other.token, sessionId: other.sessionId }) });
    assert.equal(consent.status, 200);
    assert.equal((await fixture.push(other.sessionId, other.agentToken, fixture.body(other.sessionId))).status, 410);
    assert.equal(await fixture.result(other.sessionId), undefined);
  } finally { await fixture.stop(); }
});
