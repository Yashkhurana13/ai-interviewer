import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { AccessToken } from 'livekit-server-sdk';
import { livekitServer } from '../../e2e/fixtures/livekit';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';
import { fakeRecorder } from './fake-recorder';

// Contract: an interview keeps one whole recording through three rare faults. A join report about a
// connection that has since been replaced starts nothing; a file that reached storage is joined even
// when LiveKit reports the egress as failed or no longer lists it; and where the join failed, the
// segments stay complete until the recording's own retention date and then go together.
// Regression: the replacement connection recorded twice, an uploaded segment left out of the join,
// or the sweep deleting one segment of a segments-only recording before the others.
// New; closest segments.test.ts covers the reports arriving in order and retention.test.ts a joined
// recording. Same boundaries: real HTTP, Postgres, storage and LiveKit rooms, fake recorder only.
test('a replaced connection, an unconfirmed upload and a failed join each keep one whole recording', async () => {
  const livekit = await livekitServer();
  const recorder = await fakeRecorder(livekit.env.LIVEKIT_URL), { egresses, present } = recorder;
  let fixture: Awaited<ReturnType<typeof planningFixture>> | undefined;
  try {
    fixture = await planningFixture(interviewPlan);
    await fixture.restart({ ...livekit.env, LIVEKIT_URL: recorder.url });
    const f = fixture, query = async (sql: string, values: unknown[] = []) => (await f.database.query(sql, values)).rows;
    const report = async (event: Record<string, unknown>) => {
      const body = JSON.stringify({ id: `EV_${randomUUID()}`, createdAt: String(Math.floor(Date.now() / 1000)), ...event });
      const token = new AccessToken(livekit.key, livekit.secret); token.sha256 = createHash('sha256').update(body).digest('base64');
      return fetch(f.baseURL + '/api/internal/livekit/webhook', { method: 'POST', body,
        headers: { 'Content-Type': 'application/webhook+json', Authorization: await token.toJwt() } });
    };
    const who = await f.upload();
    assert.equal((await f.job('build_plan', await f.claim('build_plan'))).status, 200);
    const session = (action: string) => fetch(f.baseURL + '/api/v1/candidate/session', { method: 'POST',
      headers: { Cookie: who.cookie, Origin: f.baseURL, 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'join' ? { action, token: who.token } : { action, token: who.token, sessionId: who.sessionId }) });
    assert.equal((await session('join')).status, 200);
    const identity = `cand-${who.candidateId}`, key = (name: string) => `rec/${who.sessionId}/${name}.mp4`;
    const joined = (sid: string) => report({ event: 'participant_joined', room: { name: `int-${who.sessionId}` }, participant: { identity, sid } });
    const put = (Key: string) => f.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key, Body: 'video', ContentType: 'video/mp4' }));
    const stored = async (Key: string) => f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key })).then(() => true, () => false);
    const segments = () => query('SELECT * FROM recordings."RecordingSegment" WHERE "sessionId"=$1 ORDER BY "createdAtUtc", "objectKey"', [who.sessionId]);

    // The candidate is in the room as connection PA_2. The report about PA_1, the connection it
    // replaced, arrives late: recording by identity now would record PA_2 a second time.
    present.set(identity, 'PA_2');
    assert.equal((await joined('PA_1')).status, 200);
    assert.equal(egresses.length, 0);
    assert.equal((await joined('PA_2')).status, 200);
    assert.deepEqual(egresses.map(item => item.filepath), [key('seg-PA_2')]);
    // A report about a candidate who has left the room starts nothing either.
    present.delete(identity);
    assert.equal((await joined('PA_3')).status, 200);
    assert.equal(egresses.length, 1);
    // An earlier try started the egress of PA_0 and then failed to save it. Its report is repeated
    // after the candidate has reconnected: the egress that exists is saved, and nothing new starts.
    // LiveKit lists a failed first try for the same file before it.
    egresses.push({ egressId: 'EG_failed_try', roomName: `int-${who.sessionId}`, identity, filepath: key('seg-PA_0'), manifest: false, status: 'EGRESS_FAILED', bytes: 0 });
    egresses.push({ egressId: 'EG_unsaved', roomName: `int-${who.sessionId}`, identity, filepath: key('seg-PA_0'), manifest: false, status: 'EGRESS_ACTIVE', bytes: 0 });
    present.set(identity, 'PA_2');
    assert.equal((await joined('PA_0')).status, 200);
    assert.equal(egresses.length, 3);
    assert.deepEqual((await segments()).map(item => item.egressId).sort(), ['EG_unsaved', egresses[0].egressId].sort());
    egresses.splice(1);

    // Three more connections, so four egresses. LiveKit calls the first one failed although its file
    // was uploaded, has forgotten the second (file uploaded too), the third failed with no file, and the
    // fourth is a short one it has also forgotten: its file arrived in the second it was asked for.
    for (const sid of ['PA_4', 'PA_5', 'PA_6']) { present.set(identity, sid); assert.equal((await joined(sid)).status, 200); }
    const times: [string, string] = ['2020-01-01T10:00:00.000Z', '2020-01-01T10:05:00.000Z'];
    Object.assign(egresses[0], { status: 'EGRESS_FAILED', times });
    egresses[2].status = 'EGRESS_FAILED';
    const [forgotten] = egresses.splice(1, 1); egresses.pop();
    // The forgotten one was asked for five minutes before its file arrived.
    await query(`UPDATE recordings."RecordingSegment" SET "createdAtUtc"=now()-interval '5 minutes' WHERE "egressId"=$1`, [forgotten.egressId]);
    await put(key('seg-PA_2')); await put(key('seg-PA_4')); await put(key('seg-PA_6'));
    // Storage reports the second of the upload, which is earlier than half a second into it.
    const second = (await f.storage.client.send(new HeadObjectCommand({ Bucket: 'resumes', Key: key('seg-PA_6') }))).LastModified!;
    await query(`UPDATE recordings."RecordingSegment" SET "createdAtUtc"=$2 WHERE "objectKey"=$1`, [key('seg-PA_6'), new Date(second.getTime() + 500)]);
    assert.equal((await session('leave')).status, 200);

    await query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='stitch_recording' AND "jobStatus"='pending'`);
    const receipt = await f.claim('stitch_recording'), planned = await f.job('stitch_recording', receipt);
    assert.equal(planned.status, 200, await planned.clone().text());
    const plan = (await planned.json()).data as { segments: { url: string; startedAtUtc: string; endedAtUtc: string }[] };
    const rows = await segments(), row = (name: string) => rows.find(item => item.objectKey === key(name));
    assert.deepEqual(['seg-PA_0', 'seg-PA_2', 'seg-PA_4', 'seg-PA_5', 'seg-PA_6'].map(name => row(name).segmentStatus), ['failed', 'ended', 'ended', 'failed', 'ended']);
    assert.deepEqual(plan.segments.map(item => new URL(item.url).pathname), [`/resumes/${key('seg-PA_2')}`, `/resumes/${key('seg-PA_4')}`, `/resumes/${key('seg-PA_6')}`]);
    assert.deepEqual([plan.segments[0].startedAtUtc, plan.segments[0].endedAtUtc], times);
    // Without LiveKit's times, the request and the upload bound the forgotten segment.
    assert.equal(plan.segments[1].startedAtUtc, row('seg-PA_4').createdAtUtc.toISOString());
    // Storage tells the upload time in whole seconds; the end is the end of that second.
    const uploaded = async (name: string) => (await f.storage.client.send(new HeadObjectCommand({ Bucket: 'resumes', Key: key(name) }))).LastModified!.getTime() + 1000;
    assert.equal(Date.parse(plan.segments[1].endedAtUtc), await uploaded('seg-PA_4'));
    assert.equal(Date.parse(plan.segments[2].endedAtUtc), await uploaded('seg-PA_6'));
    assert.ok(plan.segments.every(item => Date.parse(item.endedAtUtc) > Date.parse(item.startedAtUtc)));

    // The runner could not join the files, after an earlier try had already uploaded a joined file.
    await put(key('recording'));
    assert.equal((await f.job('stitch_recording', { ...receipt, result: { recordingStatus: 'segments_only', durationSeconds: 600, gaps: [] } })).status, 200);
    const sweep = async () => {
      await query(`UPDATE jobs."Job" SET "idempotencyKey"='previous:'||id WHERE type='retention_sweep' AND "idempotencyKey" NOT LIKE 'previous:%'`);
      const done = await f.job('retention_sweep', await f.claim('retention_sweep'));
      assert.equal(done.status, 200, await done.clone().text());
    };
    const held = async () => [(await segments()).length, (await query('SELECT id FROM recordings."Recording" WHERE "sessionId"=$1', [who.sessionId])).length,
      await stored(key('seg-PA_2')), await stored(key('seg-PA_4'))];
    // One segment is past the retention period and the other is not: the recording stays whole.
    await query(`UPDATE recordings."RecordingSegment" SET "createdAtUtc"=now()-interval '91 days' WHERE "objectKey"=$1`, [key('seg-PA_2')]);
    await sweep();
    assert.deepEqual(await held(), [5, 1, true, true]);
    // At the recording's own date everything goes together, the leftover joined file included.
    await query(`UPDATE recordings."Recording" SET "createdAtUtc"=now()-interval '91 days' WHERE "sessionId"=$1`, [who.sessionId]);
    await sweep();
    assert.deepEqual(await held(), [0, 0, false, false]);
    assert.equal(await stored(key('recording')), false);
  } finally {
    await fixture?.stop();
    await recorder.close();
    livekit.dispose();
  }
});
