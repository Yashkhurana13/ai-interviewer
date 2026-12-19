import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { planningFixture } from '../plans/planning-fixture';
import { rubric } from '../plans/fixture';

// Contract: daily scheduled HTTP maintenance deletes expired files and resume-derived text,
// preserves younger records, and retries failed storage deletes without losing the object key.
// Regression: clearing keys before deletion, skipping plan text or omitting daily insertion.
// New; closest resume.test.ts covers upload and reads, not expiry. No production seam.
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
    assert.equal((await f.job('retention_sweep', recovered)).status, 200);
  } finally { await f.stop(); }
});
