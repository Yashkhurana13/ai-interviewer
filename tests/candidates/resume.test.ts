import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createEnvironment, olderLink, startApp } from '../../e2e/fixtures/app.mjs';
import { resumeStorage } from '../../e2e/fixtures/resume-storage.ts';
import { encryptedResumePdf, resumePdf } from '../../e2e/fixtures/resume-data.ts';
import { sessionCookie } from '../../e2e/api/session.ts';
import { rubric } from '../plans/fixture.ts';

// Contract: real HTTP, Postgres, PDF.js and private MinIO enforce consent, bytes and access.
// Regression: trusting MIME/size, stale consent or caller-selected candidate exposes private data.
// New; closest consent.test.ts proves consent but never uploads or reads a file. No production seam.
test('Private resume storage enforces server PDF limits, consent and candidate/team access', async () => {
  const fixture = await createEnvironment();
  let storage: Awaited<ReturnType<typeof resumeStorage>>;
  try { storage = await resumeStorage(); }
  catch (error) { await fixture.dispose(); throw error; }
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  try {
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    const recruiter = crypto.randomUUID();
    await fixture.database.query('INSERT INTO core."Account" (id,email) VALUES ($1,\'unassigned@example.test\')', [recruiter]);
    await fixture.database.query('INSERT INTO core."AccountOrganisation" ("organisationId","accountId",role,"createdByAccountId","modifiedByAccountId") VALUES ($1,$2,\'recruiter\',$3,$3)', [fixture.env.ORGANISATION_ID, recruiter, owner]);
    const role = (await fixture.database.query('INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId") VALUES ($1,\'Backend Engineer\',\'Build services\',\'SDE 2\',900,$2,$2) RETURNING id', [fixture.env.ORGANISATION_ID, owner])).rows[0].id;
    await fixture.database.query('INSERT INTO roles."RoleRubricVersion" ("organisationId","roleId",plan,"providerProfile","plannerModel","promptHash","createdByAccountId","modifiedByAccountId") VALUES ($1,$2,$3,\'dev\',\'test-model\',\'test-prompt\',$4,$4)', [fixture.env.ORGANISATION_ID, role, rubric, owner]);
    app = await startApp({ ...fixture.env, ...storage.env, PROVIDER_PROFILE: 'dev' });
    const headers = { Cookie: sessionCookie(fixture.env.AUTH_SECRET, owner), Origin: app.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() };
    assert.equal((await fetch(app.baseURL + `/api/v1/roles/${role}/plans/approve`, { method: 'POST', headers, body: JSON.stringify({ action: 'approve', version: 1 }) })).status, 200);
    const issue = async (name: string) => {
      // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
      const added = await fetch(app!.baseURL + `/api/v1/roles/${role}/candidates`, { method: 'POST', headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ name, email: name + '@example.com' }) });
      assert.equal(added.status, 201);
      const issued = await fetch(app!.baseURL + `/api/v1/roles/${role}/candidates/${(await added.json()).data.candidateId}/invitations`, { method: 'POST', headers, body: '{}' });
      assert.equal(issued.status, 201);
      const invitation = (await issued.json()).data;
      const token = new URL(await olderLink(app!.baseURL, invitation.url)).pathname.split('/').at(-1)!;
      const response = await fetch(app!.baseURL + '/api/v1/candidate/consent', { method: 'POST', headers, body: JSON.stringify({ action: 'open', token }) });
      assert.equal(response.status, 200);
      return { token, candidateId: invitation.candidateId, cookie: response.headers.get('set-cookie')!.split(';')[0], ...(await response.json()).data };
    };
    const first = await issue('Meera'), second = await issue('Arjun');
    const upload = (bytes: Buffer, cookie = first.cookie, token = first.token, type = 'application/pdf') => fetch(app!.baseURL + '/api/v1/candidate/resume?' + new URLSearchParams({ token }), {
      method: 'POST', headers: { Origin: app!.baseURL, Cookie: cookie, 'Content-Type': type, 'X-File-Name': 'resume.pdf' }, body: new Uint8Array(bytes) });
    const get = (token = first.token, cookie = first.cookie) => fetch(app!.baseURL + '/api/v1/candidate/resume?' + new URLSearchParams({ token }), { headers: { Cookie: cookie } });
    assert.equal((await upload(resumePdf())).status, 403);
    assert.equal((await storage.client.send(new ListObjectsV2Command({ Bucket: 'resumes' }))).KeyCount, 0);
    assert.equal((await fetch(app.baseURL + '/api/v1/candidate/consent', { method: 'POST', headers: { ...headers, Cookie: first.cookie }, body: JSON.stringify({ action: 'accept', token: first.token, sessionId: first.sessionId, version: first.disclosure.version, recording: true, processing: true }) })).status, 200);
    for (const [bytes, message] of [[Buffer.from('%PDF-1.7\nnot a PDF\n%%EOF'), /valid PDF/], [resumePdf(''), /selectable text/], [encryptedResumePdf(), /password or encryption/], [Buffer.alloc(10 * 1024 * 1024 + 1), /10 MB/]] as const) {
      const response = await upload(bytes);
      assert.equal(response.status, 400, await response.clone().text());
      assert.match((await response.json()).error.message, message);
    }
    assert.equal((await upload(resumePdf(), second.cookie)).status, 403);
    assert.equal((await upload(resumePdf(), first.cookie, second.token)).status, 403);
    // A storage fault must not save resume text; retry uses the same real endpoint.
    await storage.client.send(new (await import('@aws-sdk/client-s3')).DeleteBucketCommand({ Bucket: 'resumes' }));
    assert.equal((await upload(resumePdf())).status, 503);
    const failed = (await fixture.database.query('SELECT "resumeObjectKey", "resumeText" FROM candidates."InterviewSession" WHERE id=$1', [first.sessionId])).rows[0];
    assert.deepEqual(failed, { resumeObjectKey: null, resumeText: null });
    await storage.client.send(new (await import('@aws-sdk/client-s3')).CreateBucketCommand({ Bucket: 'resumes' }));
    const uploaded = await upload(resumePdf(), first.cookie, first.token, 'application/octet-stream');
    assert.equal(uploaded.status, 200, await uploaded.clone().text());
    const saved = (await fixture.database.query('SELECT "resumeObjectKey", "resumeText" FROM candidates."InterviewSession" WHERE id=$1', [first.sessionId])).rows[0];
    assert.match(saved.resumeText, /Meera Pillai/);
    assert.ok(!JSON.stringify(await uploaded.json()).includes('Meera Pillai'));
    const object = await storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key: saved.resumeObjectKey }));
    assert.deepEqual(Buffer.from(await object.Body!.transformToByteArray()), resumePdf());
    assert.equal((await upload(resumePdf())).status, 200);
    assert.equal((await storage.client.send(new ListObjectsV2Command({ Bucket: 'resumes' }))).KeyCount, 1);
    assert.equal((await fetch(`${storage.endpoint}/resumes/${saved.resumeObjectKey}`)).status, 403);
    assert.equal((await get(first.token, second.cookie)).status, 403);
    const teamPath = `/api/v1/roles/${role}/candidates/${first.candidateId}/resume`;
    assert.equal((await fetch(app.baseURL + teamPath)).status, 401);
    assert.equal((await fetch(app.baseURL + teamPath, { headers: { Cookie: sessionCookie(fixture.env.AUTH_SECRET, recruiter) } })).status, 404);
    const authorized = await fetch(app.baseURL + teamPath, { headers });
    assert.equal(authorized.status, 200);
    const signed = (await authorized.json()).data.url;
    assert.equal(new URL(signed).searchParams.get('X-Amz-Expires'), '60');
    assert.deepEqual(Buffer.from(await (await fetch(signed)).arrayBuffer()), resumePdf());
    assert.equal((await get()).status, 200);
    await app.stop(); app = await startApp({ ...fixture.env, ...storage.env, PROVIDER_PROFILE: 'dev' });
    assert.equal((await get()).status, 200);
  } catch (error) { console.error(app?.output()); throw error; }
  finally { await app?.stop(); storage.dispose(); await fixture.dispose(); }
});
