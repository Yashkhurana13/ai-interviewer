import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createEnvironment, olderLink, startApp } from '../../e2e/fixtures/app.mjs';
import { resumeStorage } from '../../e2e/fixtures/resume-storage';
import { resumePdf } from '../../e2e/fixtures/resume-data';
import { startIn } from '../../e2e/fixtures/start-in';
import { sessionCookie } from '../../e2e/api/session';
import { rubric } from './fixture';

export async function planningFixture(initialPlan: unknown) {
  const fixture = await createEnvironment();
  let storage: Awaited<ReturnType<typeof resumeStorage>> | undefined;
  let app: Awaited<ReturnType<typeof startApp>> | undefined;
  // `plan` may be a function of the request, for a model that answers differently each time.
  const model = { plan: initialPlan, unsafe: false as boolean | ((body: string) => boolean), malformed: false, status: 200, calls: 0, requests: [] as string[],
    hang: false, hung: [] as import('node:http').ServerResponse[] };
  const provider = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    model.calls++; model.requests.push(body);
    if (model.status !== 200) {
      response.writeHead(model.status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }));
      return;
    }
    // A model that never answers, until the test lets go.
    if (model.hang) return void model.hung.push(response);
    const schema = JSON.parse(body).generationConfig.responseJsonSchema;
    const result = schema.properties.containsInstructions ? { containsInstructions: typeof model.unsafe === 'function' ? model.unsafe(body) : model.unsafe }
      : typeof model.plan === 'function' ? model.plan(body) : model.plan;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40 }, candidates: [{ finishReason: 'STOP', content: {
      parts: [{ text: model.malformed ? 'broken JSON' : JSON.stringify(result) }],
    } }] }));
  });
  const secret = crypto.randomUUID() + crypto.randomUUID();
  const stop = async () => { await app?.stop(); provider.closeAllConnections();
    if (provider.listening) await new Promise<void>(resolve => provider.close(() => resolve()));
    storage?.dispose(); await fixture.dispose(); };
  try {
    storage = await resumeStorage();
    provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
    const address = provider.address(); if (!address || typeof address === 'string') throw new Error('No provider address');
    const owner = (await fixture.database.query('SELECT id FROM core."Account" WHERE email=$1', [fixture.env.OWNER_EMAIL])).rows[0].id;
    // One base seed: the approved upstream rubric exists before this task's public flow.
    // Keep the real approval contract: approval time and approving owner are a pair.
    const role = (await fixture.database.query(`INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId")
      VALUES ($1,'Backend engineer','Build Go services','SDE 2',900,$2,$2) RETURNING id`, [fixture.env.ORGANISATION_ID, owner])).rows[0].id;
    await fixture.database.query(`INSERT INTO roles."RoleRubricVersion" ("organisationId","roleId",plan,"providerProfile","plannerModel","promptHash","approvedAtUtc","approvedByAccountId","createdByAccountId","modifiedByAccountId")
      VALUES ($1,$2,$3,'dev','test-model','test-prompt',now(),$4,$4,$4)`, [fixture.env.ORGANISATION_ID, role, rubric, owner]);
    const env = { ...fixture.env, ...storage.env, JOB_WORKER_SECRET: secret, PROVIDER_PROFILE: 'dev',
      GEMINI_API_KEY: 'test-key', TEST_PLANNER_ORIGIN: `http://127.0.0.1:${address.port}`, RETENTION_DAYS: '90' };
    app = await startApp(env);
    const headers = () => ({ Cookie: sessionCookie(fixture.env.AUTH_SECRET, owner), Origin: app!.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() });
    const job = async (action: string, body = {}, token = secret) => fetch(app!.baseURL + '/api/internal/jobs/' + action, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    // Pass a candidate to issue that person a new link instead of adding someone.
    const upload = async (text?: string, existing?: string) => {
      const candidates = app!.baseURL + `/api/v1/roles/${role}/candidates`;
      const added = existing ? null : await fetch(candidates, { method: 'POST', headers: headers(), body: JSON.stringify({ name: 'Meera Pillai', email: `meera-${crypto.randomUUID()}@example.test` }) });
      if (added) assert.equal(added.status, 201, await added.clone().text());
      // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
      const issued = await fetch(`${candidates}/${existing ?? (await added!.json()).data.candidateId}/invitations`, { method: 'POST', headers: headers(), body: '{}' });
      assert.equal(issued.status, 201, await issued.clone().text());
      const link = (await issued.json()).data;
      const token = new URL(await olderLink(app!.baseURL, link.url)).pathname.split('/').at(-1)!;
      return { candidateId: link.candidateId as string, ...await admit(token, text) };
    };
    // Agrees to the terms and uploads a resume with a link that is ready for it: an older one, or a booked one.
    const admit = async (token: string, text?: string) => {
      const open = await fetch(app!.baseURL + '/api/v1/candidate/consent', { method: 'POST', headers: headers(), body: JSON.stringify({ action: 'open', token }) });
      assert.equal(open.status, 200);
      const cookie = open.headers.get('set-cookie')!.split(';')[0], data = (await open.json()).data;
      const accepted = await fetch(app!.baseURL + '/api/v1/candidate/consent', { method: 'POST', headers: { ...headers(), Cookie: cookie }, body: JSON.stringify({ action: 'accept', token, sessionId: data.sessionId, version: data.disclosure.version, recording: true, processing: true }) });
      assert.equal(accepted.status, 200);
      const again = () => fetch(app!.baseURL + '/api/v1/candidate/resume?' + new URLSearchParams({ token }), {
        method: 'POST', headers: { Origin: app!.baseURL, Cookie: cookie, 'Content-Type': 'application/pdf', 'X-File-Name': 'resume.pdf' }, body: new Uint8Array(resumePdf(text)) });
      const uploaded = await again(); assert.equal(uploaded.status, 200, await uploaded.clone().text());
      return { sessionId: data.sessionId as string, token, cookie, again };
    };
    // A candidate who came the way candidates do: emailed, booked, consented. `send` uploads their resume.
    const book = async (name: string, pick = 0) => {
      const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.test`;
      const added = await fetch(`${app!.baseURL}/api/v1/roles/${role}/candidates`, { method: 'POST', headers: headers(), body: JSON.stringify({ name: `${name} Pillai`, email }) });
      assert.equal(added.status, 201, await added.clone().text());
      assert.equal((await job('send_invite', await claim('send_invite'))).status, 200);
      const token = new URL(fixture.mail.link(email)).pathname.split('/').at(-1)!, candidateId = (await added.json()).data.candidateId as string;
      const { starts } = (await (await fetch(`${app!.baseURL}/api/v1/candidate/slots?token=${token}`)).json()).data;
      const post = (path: string, body: unknown, cookie = '') => fetch(`${app!.baseURL}/api/v1/candidate/${path}`, { method: 'POST',
        headers: { Origin: app!.baseURL, Cookie: cookie, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(body) });
      const booked = await post('booking', { token, start: starts[pick], timeZone: 'Asia/Kolkata' });
      assert.equal(booked.status, 201, await booked.clone().text());
      const cookie = booked.headers.get('set-cookie')!.split(';')[0];
      const opened = (await (await post('consent', { action: 'open', token }, cookie)).json()).data;
      const send = () => fetch(`${app!.baseURL}/api/v1/candidate/resume?token=${token}`, { method: 'POST',
        headers: { Origin: app!.baseURL, Cookie: cookie, 'Content-Type': 'application/pdf', 'X-File-Name': 'resume.pdf' }, body: new Uint8Array(resumePdf()) });
      const agree = () => post('consent', { action: 'accept', token, sessionId: opened.sessionId, version: opened.disclosure.version, recording: true, processing: true }, cookie);
      return { sessionId: opened.sessionId as string, candidateId, email, token, cookie, start: starts[pick] as string, agree, send };
    };
    const claim = async (kind: string) => {
      for (let i = 0; i < 10; i++) {
        const response = await job('claim'); assert.equal(response.status, 200);
        const next = (await response.json()).data;
        if (!next) throw new Error('Expected queued job. Open jobs: ' + JSON.stringify((await fixture.database.query(`SELECT type, "jobStatus", attempts, "dueAtUtc", now() AS now FROM jobs."Job" WHERE "jobStatus"<>'completed' ORDER BY "dueAtUtc" LIMIT 5`)).rows));
        const receipt = { id: next.id, claimToken: next.claimToken };
        if (next.type === kind) return receipt;
        const completed = await job(next.type, receipt); assert.equal(completed.status, 200, await completed.clone().text());
      }
      throw new Error('Too many unrelated jobs');
    };
    return { ...fixture, storage, model, role: role as string, owner: headers, upload, admit, book, job,
      startIn: (sessionId: string, minutes: number) => startIn(fixture.database, sessionId, minutes), claim, stop,
      get baseURL() { return app!.baseURL; },
      async restart(overrides: Record<string, string> = {}) { await app!.stop(); app = await startApp({ ...env, ...overrides }); } };
  } catch (error) { await stop(); throw error; }
}
