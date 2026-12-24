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
// Regression: an unsigned or replayed report starting a recording, a rejoin overwriting the first file or
// going unrecorded while the first file is still closing, a join failure that is not stored as segments,
// recording without consent, a segment missing from the join because its report was lost, or a public file.
// New; closest admission.test.ts ends when the room opens and worker.test.ts at one-request jobs.
// Real HTTP, Postgres, storage and LiveKit rooms. Only LiveKit's Egress service is a fake: it needs
// a headless browser and Redis, and its API is the storage-side boundary this part calls.
test('signed room reports record one private file per connection and a lost report is recovered', async () => {
  const livekit = await livekitServer();
  const egresses: { egressId: string; roomName: string; identity: string; filepath: string; manifest: boolean; status: string; bytes: number }[] = [];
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
      egresses.push({ egressId: `EG_${randomUUID()}`, roomName, identity, filepath: fileOutputs[0].filepath, manifest: !fileOutputs[0].disableManifest, status: 'EGRESS_ACTIVE', bytes: 0 });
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
    // LiveKit gives each connection of a participant its own id.
    const connect = (sid: string) => ({ event: 'participant_joined', room, participant: { ...candidate, sid } });
    const key = (sessionId: string, sid: string) => `rec/${sessionId}/seg-${sid}.mp4`;

    // Unsigned, or signed with another secret: refused, and nothing is recorded.
    const unsigned = await fetch(f.baseURL + '/api/internal/livekit/webhook', { method: 'POST', body: JSON.stringify({ id: 'EV_x', ...connect('PA_1') }) });
    assert.equal(unsigned.status, 401);
    assert.equal((await unsigned.json()).error.code, 'ACCESS_DENIED');
    assert.equal((await report(connect('PA_1'), randomUUID() + randomUUID())).status, 401);
    // The interviewer joining is not a candidate connection.
    assert.equal((await report({ ...connect('PA_9'), participant: { identity: 'agent-interviewer', sid: 'PA_9' } })).status, 200);
    assert.deepEqual([egresses.length, (await segments(who.sessionId)).length], [0, 0]);

    // First connection: one file in this interview's folder, with no manifest beside it. The same report
    // again, or a new report about the same connection, starts nothing.
    const first = { ...connect('PA_1'), id: `EV_${randomUUID()}` };
    assert.equal((await report(first)).status, 200);
    assert.equal((await report(first)).status, 200);
    assert.equal((await report(connect('PA_1'))).status, 200);
    assert.deepEqual(egresses.map(item => [item.roomName, item.identity, item.filepath, item.manifest]), [[room.name, candidate.identity, key(who.sessionId, 'PA_1'), false]]);
    assert.deepEqual((await segments(who.sessionId)).map(row => [row.egressId, row.objectKey, row.segmentStatus]), [[egresses[0].egressId, egresses[0].filepath, 'recording']]);

    // The candidate drops and is back before Egress has finished the first file: the new
    // connection gets its own file, and the first one is not overwritten.
    egresses[0].status = 'EGRESS_ENDING';
    assert.equal((await report(connect('PA_2'))).status, 200);
    assert.deepEqual(egresses.map(item => item.filepath), [key(who.sessionId, 'PA_1'), key(who.sessionId, 'PA_2')]);

    // Egress finishes the first file and reports that it ended.
    const store = (item: typeof egresses[number]) => { item.status = 'EGRESS_COMPLETE'; item.bytes = 11;
      return f.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key: item.filepath, Body: 'segment one', ContentType: 'video/mp4' })); };
    await store(egresses[0]);
    assert.equal((await report({ event: 'egress_ended', egressInfo: egressInfo(egresses[0]) })).status, 200);
    const [ended, running] = await segments(who.sessionId);
    assert.deepEqual([ended.segmentStatus, ended.sizeBytes, ended.startedAtUtc.toISOString(), ended.endedAtUtc.toISOString()], ['ended', '11', ...times[1]]);
    assert.deepEqual([running.objectKey, running.segmentStatus], [key(who.sessionId, 'PA_2'), 'recording']);
    // A report about a file outside this interview's folder is not stored.
    assert.equal((await report({ event: 'egress_ended', egressInfo: egressInfo({ ...egresses[0], egressId: 'EG_other', filepath: key('other', 'PA_1') }) })).status, 200);
    assert.equal((await segments(who.sessionId)).length, 2);

    // The candidate ends the interview. The "egress ended" report of the second file is lost.
    await store(egresses[1]);
    assert.equal((await session('leave', who)).status, 200);
    // Without consent a later connection is not recorded.
    await query('UPDATE candidates."InterviewSession" SET consent=NULL WHERE id=$1', [who.sessionId]);
    assert.equal((await report(connect('PA_3'))).status, 200);
    assert.equal(egresses.length, 2);

    // The stitch job reconciles with LiveKit's list, then hands the runner signed links only.
    const stitch = async () => {
      await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='stitch_recording' AND "jobStatus"='pending'`);
      const receipt = await f.claim('stitch_recording'), planned = await f.job('stitch_recording', receipt);
      assert.equal(planned.status, 200, await planned.clone().text());
      return { receipt, plan: (await planned.json()).data as { uploadUrl: string; segments: { url: string; startedAtUtc: string; endedAtUtc: string }[] } };
    };
    const { receipt, plan } = await stitch();
    assert.deepEqual((await segments(who.sessionId)).map(row => row.segmentStatus), ['ended', 'ended']);
    assert.deepEqual(plan.segments.map(item => [item.startedAtUtc, item.endedAtUtc]), [times[1], times[2]]);
    // Private: the plain address is refused, the signed link works, and it is short-lived.
    for (const [index, item] of plan.segments.entries()) {
      const link = new URL(item.url);
      assert.equal(link.pathname, `/resumes/${key(who.sessionId, `PA_${index + 1}`)}`);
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
    const recordings = (id: string) => query('SELECT * FROM recordings."Recording" WHERE "sessionId"=$1', [id]);
    const [recording] = await recordings(who.sessionId);
    assert.deepEqual([recording.objectKey, recording.recordingStatus, recording.durationSeconds, recording.gaps],
      [`rec/${who.sessionId}/recording.mp4`, 'stitched', 520, result.gaps]);
    const status = async (id: string) => (await query('SELECT "jobStatus" FROM jobs."Job" WHERE id=$1', [id]))[0].jobStatus;
    assert.equal(await status(receipt.id), 'completed');

    // Another interview, where the runner could not join the files: the segments stay the recording.
    const other = await f.upload();
    assert.equal((await f.job('build_plan', await f.claim('build_plan'))).status, 200);
    assert.equal((await session('join', other)).status, 200);
    for (const sid of ['PA_1', 'PA_2']) {
      assert.equal((await report({ event: 'participant_joined', room: { name: `int-${other.sessionId}` }, participant: { identity: `cand-${other.candidateId}`, sid } })).status, 200);
      await store(egresses.at(-1)!);
      assert.equal((await report({ event: 'egress_ended', egressInfo: egressInfo(egresses.at(-1)!) })).status, 200);
    }
    assert.equal((await session('leave', other)).status, 200);
    const failed = await stitch();
    const fallback = await f.job('stitch_recording', { ...failed.receipt, result: { recordingStatus: 'segments_only', durationSeconds: 520, gaps: result.gaps } });
    assert.equal(fallback.status, 200, await fallback.clone().text());
    assert.equal(await status(failed.receipt.id), 'completed');
    const [kept] = await recordings(other.sessionId);
    assert.deepEqual([kept.objectKey, kept.recordingStatus, kept.durationSeconds, kept.gaps], [null, 'segments_only', 520, result.gaps]);
    assert.deepEqual((await segments(other.sessionId)).map(row => [row.objectKey, row.segmentStatus]),
      [[key(other.sessionId, 'PA_1'), 'ended'], [key(other.sessionId, 'PA_2'), 'ended']]);
    for (const item of failed.plan.segments) assert.equal(await (await fetch(item.url)).text(), 'segment one');
  } finally {
    await fixture?.stop();
    proxy.closeAllConnections(); if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    livekit.dispose();
  }
});
