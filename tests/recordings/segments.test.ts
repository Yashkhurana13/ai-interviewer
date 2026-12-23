import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { AccessToken } from 'livekit-server-sdk';
import { livekitServer } from '../../e2e/fixtures/livekit';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

// Contract: only a report signed by the room server is acted on; each consented candidate connection
// gets one recording file in the interview's private folder; a lost "egress ended" report is recovered
// from LiveKit's own list before the files are joined; and the files are reachable only through
// short-lived signed links given to the job runner.
// Regression: an unsigned or replayed report starting a recording, a rejoin overwriting the first file,
// recording without consent, a segment missing from the join because its report was lost, or a public file.
// New; closest admission.test.ts ends when the room opens and worker.test.ts at one-request jobs.
// Real HTTP, Postgres, storage and LiveKit rooms. Only LiveKit's Egress service is a fake: it needs
// a headless browser and Redis, and its API is the storage-side boundary this part calls.
test('signed room reports record one private file per connection and a lost report is recovered', async () => {
  const livekit = await livekitServer();
  const egresses: { egressId: string; roomName: string; identity: string; filepath: string; status: string; bytes: number }[] = [];
  const egressInfo = (item: typeof egresses[number]) => ({ egressId: item.egressId, roomName: item.roomName, status: item.status,
    participant: { roomName: item.roomName, identity: item.identity, fileOutputs: [{ filepath: item.filepath }] },
    fileResults: item.status === 'EGRESS_COMPLETE' ? [{ filename: item.filepath, size: String(item.bytes),
      startedAt: String(BigInt(Date.parse(times[item.filepath.at(-5)!][0])) * 1_000_000n), endedAt: String(BigInt(Date.parse(times[item.filepath.at(-5)!][1])) * 1_000_000n) }] : [] });
  // Segment 1 runs 10:00:00 to 10:05:00 and segment 2 from 10:05:20 to 10:09:00.
  const times: Record<string, [string, string]> = { 1: ['2026-12-24T10:00:00.000Z', '2026-12-24T10:05:00.000Z'], 2: ['2026-12-24T10:05:20.000Z', '2026-12-24T10:09:00.000Z'] };
  // Everything except the Egress service goes to the real LiveKit server.
  const proxy = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    const reply = (data: unknown) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data)); };
    if (request.url === '/twirp/livekit.Egress/StartParticipantEgress') {
      const { roomName, identity, fileOutputs } = JSON.parse(body);
      egresses.push({ egressId: `EG_${randomUUID()}`, roomName, identity, filepath: fileOutputs[0].filepath, status: 'EGRESS_ACTIVE', bytes: 0 });
      return reply(egressInfo(egresses.at(-1)!));
    }
    if (request.url === '/twirp/livekit.Egress/ListEgress') return reply({ items: egresses.filter(item => item.roomName === JSON.parse(body).roomName).map(egressInfo) });
    const forwarded = await fetch(livekit.env.LIVEKIT_URL.replace('ws:', 'http:') + request.url, { method: 'POST', body,
      headers: { 'Content-Type': request.headers['content-type']!, Authorization: request.headers.authorization! } });
    response.statusCode = forwarded.status; response.setHeader('Content-Type', forwarded.headers.get('content-type') ?? 'application/json');
    response.end(await forwarded.text());
  });
  let fixture: Awaited<ReturnType<typeof planningFixture>> | undefined;
  try {
    proxy.listen(0, '127.0.0.1'); await once(proxy, 'listening');
    const address = proxy.address(); if (!address || typeof address === 'string') throw new Error('No proxy address');
    fixture = await planningFixture(interviewPlan);
    await fixture.restart({ ...livekit.env, LIVEKIT_URL: `ws://127.0.0.1:${address.port}` });
    const f = fixture, query = async (sql: string, values: unknown[] = []) => (await f.database.query(sql, values)).rows;
    const segments = (id: string) => query('SELECT * FROM recordings."RecordingSegment" WHERE "sessionId"=$1 ORDER BY "createdAtUtc", "objectKey"', [id]);
    const session = (action: string, who: { token: string; cookie: string; sessionId: string }) => fetch(f.baseURL + '/api/v1/candidate/session', { method: 'POST',
      headers: { Cookie: who.cookie, Origin: f.baseURL, 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'join' ? { action, token: who.token } : { action, token: who.token, sessionId: who.sessionId }) });
    // LiveKit signs a report with a token that carries the hash of the body.
    const report = async (event: Record<string, unknown>, secret = livekit.secret) => {
      const body = JSON.stringify({ id: `EV_${randomUUID()}`, createdAt: String(Math.floor(Date.now() / 1000)), ...event });
      const token = new AccessToken(livekit.key, secret); token.sha256 = createHash('sha256').update(body).digest('base64');
      return fetch(f.baseURL + '/api/internal/livekit/webhook', { method: 'POST', body,
        headers: { 'Content-Type': 'application/webhook+json', Authorization: await token.toJwt() } });
    };

    const who = await f.upload();
    assert.equal((await f.job('build_plan', await f.claim('build_plan'))).status, 200);
    assert.equal((await session('join', who)).status, 200);
    const room = { name: `int-${who.sessionId}` }, candidate = { identity: `cand-${who.candidateId}` };
    const joined = { event: 'participant_joined', room, participant: candidate };

    // Unsigned, or signed with another secret: refused, and nothing is recorded.
    const unsigned = await fetch(f.baseURL + '/api/internal/livekit/webhook', { method: 'POST', body: JSON.stringify({ id: 'EV_x', ...joined }) });
    assert.equal(unsigned.status, 401);
    assert.equal((await unsigned.json()).error.code, 'ACCESS_DENIED');
    assert.equal((await report(joined, randomUUID() + randomUUID())).status, 401);
    // The interviewer joining is not a candidate connection.
    assert.equal((await report({ ...joined, participant: { identity: 'agent-interviewer' } })).status, 200);
    assert.deepEqual([egresses.length, (await segments(who.sessionId)).length], [0, 0]);

    // First connection: one file in this interview's folder. A repeat of the same report starts nothing.
    const first = { ...joined, id: `EV_${randomUUID()}` };
    assert.equal((await report(first)).status, 200);
    assert.equal((await report(first)).status, 200);
    assert.deepEqual(egresses.map(item => [item.roomName, item.identity, item.filepath]), [[room.name, candidate.identity, `rec/${who.sessionId}/seg-1.mp4`]]);
    assert.deepEqual((await segments(who.sessionId)).map(row => [row.egressId, row.objectKey, row.segmentStatus]), [[egresses[0].egressId, egresses[0].filepath, 'recording']]);

    // The candidate drops: Egress writes the file and reports that it ended.
    const store = (item: typeof egresses[number]) => { item.status = 'EGRESS_COMPLETE'; item.bytes = 11;
      return f.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key: item.filepath, Body: 'segment one', ContentType: 'video/mp4' })); };
    await store(egresses[0]);
    assert.equal((await report({ event: 'egress_ended', egressInfo: egressInfo(egresses[0]) })).status, 200);
    const [ended] = await segments(who.sessionId);
    assert.deepEqual([ended.segmentStatus, ended.sizeBytes, ended.startedAtUtc.toISOString(), ended.endedAtUtc.toISOString()], ['ended', '11', ...times[1]]);
    // The first report arrives once more after its file is finished: it must not start another file.
    assert.equal((await report(first)).status, 200);
    assert.equal(egresses.length, 1);
    // A report about a file outside this interview's folder is not stored.
    assert.equal((await report({ event: 'egress_ended', egressInfo: egressInfo({ ...egresses[0], egressId: 'EG_other', filepath: 'rec/other/seg-1.mp4' }) })).status, 200);
    assert.equal((await segments(who.sessionId)).length, 1);

    // Rejoin: a second file, and the first one is not overwritten.
    assert.equal((await report(joined)).status, 200);
    assert.deepEqual((await segments(who.sessionId)).map(row => [row.objectKey, row.segmentStatus]),
      [[`rec/${who.sessionId}/seg-1.mp4`, 'ended'], [`rec/${who.sessionId}/seg-2.mp4`, 'recording']]);

    // The candidate ends the interview. The "egress ended" report of the second file is lost.
    await store(egresses[1]);
    assert.equal((await session('leave', who)).status, 200);
    // Without consent a later connection is not recorded.
    await query('UPDATE candidates."InterviewSession" SET consent=NULL WHERE id=$1', [who.sessionId]);
    assert.equal((await report(joined)).status, 200);
    assert.equal(egresses.length, 2);

    // The stitch job reconciles with LiveKit's list, then hands the runner signed links only.
    await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='stitch_recording'`);
    const receipt = await f.claim('stitch_recording');
    const planned = await f.job('stitch_recording', receipt);
    assert.equal(planned.status, 200, await planned.clone().text());
    const plan = (await planned.json()).data;
    assert.deepEqual((await segments(who.sessionId)).map(row => row.segmentStatus), ['ended', 'ended']);
    assert.deepEqual(plan.segments.map((item: { startedAtUtc: string; endedAtUtc: string }) => [item.startedAtUtc, item.endedAtUtc]), [times[1], times[2]]);
    // Private: the plain address is refused, the signed link works, and it is short-lived.
    for (const [index, item] of plan.segments.entries()) {
      const link = new URL(item.url);
      assert.equal(link.pathname, `/resumes/rec/${who.sessionId}/seg-${index + 1}.mp4`);
      assert.equal((await fetch(link.origin + link.pathname)).status, 403);
      assert.equal(await (await fetch(link)).text(), 'segment one');
      assert.ok(Number(link.searchParams.get('X-Amz-Expires')) <= 900);
    }

    // The runner uploads the joined file and reports it. The claim outlives the default minute.
    const [held] = await query(`SELECT "claimExpiresAtUtc" > now() + interval '10 minutes' AS long FROM jobs."Job" WHERE id=$1`, [receipt.id]);
    assert.equal(held.long, true);
    assert.equal((await fetch(plan.uploadUrl, { method: 'PUT', body: 'joined', headers: { 'Content-Type': 'video/mp4' } })).status, 200);
    const result = { recordingStatus: 'stitched', durationSeconds: 520, gaps: [{ afterSeconds: 300, seconds: 20 }] };
    assert.equal((await f.job('stitch_recording', { ...receipt, result: { ...result, extra: true } })).status, 400);
    const saved = await f.job('stitch_recording', { ...receipt, result });
    assert.equal(saved.status, 200, await saved.clone().text());
    const [recording] = await query('SELECT * FROM recordings."Recording" WHERE "sessionId"=$1', [who.sessionId]);
    assert.deepEqual([recording.objectKey, recording.recordingStatus, recording.durationSeconds, recording.gaps],
      [`rec/${who.sessionId}/recording.mp4`, 'stitched', 520, result.gaps]);
    assert.equal((await query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [receipt.id]))[0].jobStatus, 'completed');
  } finally {
    await fixture?.stop();
    proxy.closeAllConnections(); if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    livekit.dispose();
  }
});
