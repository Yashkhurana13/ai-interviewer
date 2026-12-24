import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { planningFixture } from '../plans/planning-fixture';
import { rubric } from '../plans/fixture';

// Contract: daily scheduled HTTP maintenance deletes expired files and resume-derived text,
// preserves younger records, and retries failed storage deletes without losing the object key.
// Regression: clearing keys before deletion, skipping plan text or omitting daily insertion.
// New; closest resume.test.ts covers upload and reads, not expiry. No production seam.
// Extended for recordings: the same sweep deletes an old interview's segment files, joined file and
// their rows, and keeps a younger interview's. Regression: recordings kept past the notice's 90 days,
// or rows removed while a failed storage delete leaves the file behind with nothing pointing at it.
test('daily retention removes old resumes and plan text while keeping younger data and retrying storage failures', async () => {
  const plan = { topics: rubric.topicAreas.map(id => ({ id, reason: 'Required', budgetSeconds: 200,
    openingQuestion: 'Describe your project.', probes: [], mustCover: true })),
    reserveBank: Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, kind: i % 2 ? 'technical' : 'behavioural', question: 'Explain a choice.', easierVariant: 'Give one example.' })) };
  const f = await planningFixture(plan);
  try {
    const old = await f.upload();
    // Drain the first scheduled sweep before ageing data; its UTC period is already recorded.
    let receipt = await f.claim('build_plan');
    assert.equal((await f.job('build_plan', receipt)).status, 200);
    const young = await f.upload();
    receipt = await f.claim('build_plan'); assert.equal((await f.job('build_plan', receipt)).status, 200);
    await f.database.query(`UPDATE candidates."InterviewSession" SET "resumeUploadedAtUtc"=now()-interval '91 days' WHERE id=$1`, [old.sessionId]);
    await f.database.query(`UPDATE roles."InterviewPlan" SET "expiresAtUtc"=now()-interval '1 day' WHERE "sessionId"=$1`, [old.sessionId]);
    const recorded = async (sessionId: string, age: string) => {
      const keys = [`rec/${sessionId}/seg-1.mp4`, `rec/${sessionId}/recording.mp4`];
      for (const Key of keys) await f.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key, Body: 'video' }));
      await f.database.query(`INSERT INTO recordings."RecordingSegment" ("organisationId","sessionId","egressId","objectKey","segmentStatus","createdAtUtc")
        VALUES ($1,$2,$3,$4,'ended',now()-$5::interval)`, [f.env.ORGANISATION_ID, sessionId, `EG_${sessionId}`, keys[0], age]);
      await f.database.query(`INSERT INTO recordings."Recording" ("organisationId","sessionId","objectKey","durationSeconds",gaps,"recordingStatus","createdAtUtc")
        VALUES ($1,$2,$3,60,'[]','stitched',now()-$4::interval)`, [f.env.ORGANISATION_ID, sessionId, keys[1], age]);
      return keys;
    };
    const oldRecording = await recorded(old.sessionId, '91 days'), youngRecording = await recorded(young.sessionId, '89 days');
    const recordingRows = async (sessionId: string) => (await f.database.query(`SELECT (SELECT count(*) FROM recordings."RecordingSegment" WHERE "sessionId"=$1)::int
      + (SELECT count(*) FROM recordings."Recording" WHERE "sessionId"=$1)::int AS n`, [sessionId])).rows[0].n;
    const key = (await f.database.query('SELECT "resumeObjectKey" FROM candidates."InterviewSession" WHERE id=$1', [old.sessionId])).rows[0].resumeObjectKey;
    // Advancing the scheduler's period uses the existing database clock fixture pattern.
    await f.database.query(`UPDATE jobs."Job" SET "idempotencyKey"='previous:'||id WHERE type='retention_sweep'`);
    const sweep = await f.claim('retention_sweep');
    assert.equal((await f.job('claim')).status, 200);
    assert.equal((await f.database.query(`SELECT count(*)::int AS n FROM jobs."Job" WHERE "idempotencyKey" LIKE 'retention_sweep:%'`)).rows[0].n, 1);
    await f.restart({ S3_SECRET_ACCESS_KEY: 'wrong-secret' });
    assert.equal((await f.job('retention_sweep', sweep)).status, 503);
    const failed = (await f.database.query('SELECT "resumeText", "resumeObjectKey" FROM candidates."InterviewSession" WHERE id=$1', [old.sessionId])).rows[0];
    assert.ok(failed.resumeText); assert.equal(failed.resumeObjectKey, key);
    assert.ok((await f.database.query('SELECT plan FROM roles."InterviewPlan" WHERE "sessionId"=$1', [old.sessionId])).rows[0].plan);
    assert.equal(await recordingRows(old.sessionId), 2);
    assert.equal((await f.job('fail', sweep)).status, 200);
    await f.database.query('UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1', [sweep.id]);
    await f.restart();
    const recovered = await f.claim('retention_sweep');
    const done = await f.job('retention_sweep', recovered);
    assert.equal(done.status, 200, await done.clone().text());
    const rows = (await f.database.query(`SELECT id,"resumeText","resumeObjectKey" FROM candidates."InterviewSession" WHERE id=ANY($1::uuid[])`, [[old.sessionId, young.sessionId]])).rows;
    assert.equal(rows.find(row => row.id === old.sessionId).resumeText, null);
    assert.equal(rows.find(row => row.id === old.sessionId).resumeObjectKey, null);
    assert.ok(rows.find(row => row.id === young.sessionId).resumeText);
    assert.equal((await f.database.query('SELECT plan FROM roles."InterviewPlan" WHERE "sessionId"=$1', [old.sessionId])).rows[0].plan, null);
    assert.deepEqual((await f.database.query('SELECT plan FROM roles."InterviewPlan" WHERE "sessionId"=$1', [young.sessionId])).rows[0].plan, plan);
    await assert.rejects(f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: key })));
    assert.deepEqual([await recordingRows(old.sessionId), await recordingRows(young.sessionId)], [0, 2]);
    for (const Key of oldRecording) await assert.rejects(f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key })));
    for (const Key of youngRecording) await f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key }));
    assert.equal((await f.job('retention_sweep', recovered)).status, 200);

    // The cutoff falls between a segment and its joined file: the segment goes, the joined file stays
    // until its own date. A joined file that no row names goes with the segments.
    await f.database.query(`UPDATE recordings."RecordingSegment" SET "createdAtUtc"=now()-interval '91 days' WHERE "sessionId"=$1`, [young.sessionId]);
    const orphan = `rec/${old.sessionId}/recording.mp4`;
    await f.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key: orphan, Body: 'video' }));
    await f.database.query(`INSERT INTO recordings."RecordingSegment" ("organisationId","sessionId","egressId","objectKey","segmentStatus","createdAtUtc")
      VALUES ($1,$2,'EG_orphan',$3,'ended',now()-interval '91 days')`, [f.env.ORGANISATION_ID, old.sessionId, `rec/${old.sessionId}/seg-2.mp4`]);
    // A retry that stored "segments only" after an earlier upload: its younger row names no joined file,
    // so it must not keep the uploaded one alive.
    await f.database.query(`INSERT INTO recordings."Recording" ("organisationId","sessionId","durationSeconds",gaps,"recordingStatus","createdAtUtc")
      VALUES ($1,$2,60,'[]','segments_only',now()-interval '89 days')`, [f.env.ORGANISATION_ID, old.sessionId]);
    await f.database.query(`UPDATE jobs."Job" SET "idempotencyKey"='previous:'||id WHERE type='retention_sweep' AND "idempotencyKey" NOT LIKE 'previous:%'`);
    assert.equal((await f.job('retention_sweep', await f.claim('retention_sweep'))).status, 200);
    assert.deepEqual([await recordingRows(young.sessionId), await recordingRows(old.sessionId)], [1, 1]);
    await assert.rejects(f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: youngRecording[0] })));
    await f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: youngRecording[1] }));
    await assert.rejects(f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: orphan })));

    // A later sweep finds no resume to delete, so the storage failure is in the recording delete itself:
    // the rows must stay as the only pointers to the files, and the retry must delete files and rows.
    await f.database.query(`UPDATE recordings."Recording" SET "createdAtUtc"=now()-interval '91 days' WHERE "sessionId"=$1`, [young.sessionId]);
    await f.database.query(`UPDATE jobs."Job" SET "idempotencyKey"='previous:'||id WHERE type='retention_sweep' AND "idempotencyKey" NOT LIKE 'previous:%'`);
    const later = await f.claim('retention_sweep');
    await f.restart({ S3_SECRET_ACCESS_KEY: 'wrong-secret' });
    assert.equal((await f.job('retention_sweep', later)).status, 503);
    assert.equal(await recordingRows(young.sessionId), 1);
    assert.equal((await f.job('fail', later)).status, 200);
    await f.database.query('UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE id=$1', [later.id]);
    await f.restart();
    assert.equal((await f.job('retention_sweep', await f.claim('retention_sweep'))).status, 200);
    assert.equal(await recordingRows(young.sessionId), 0);
    await assert.rejects(f.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: youngRecording[1] })));
  } finally { await f.stop(); }
});
