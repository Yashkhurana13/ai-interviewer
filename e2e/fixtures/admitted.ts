import type { BrowserContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { resumePdf } from './resume-data';

// A candidate who has consented and uploaded a resume, for a role with an approved plan.
export async function admittedCandidate(owner: BrowserContext, candidate: BrowserContext, baseURL: string, again?: { role: string; candidateId: string }) {
  const api = baseURL + '/api/v1/roles', headers = { Origin: baseURL };
  let role = again?.role;
  if (!role) {
    const created = await owner.request.post(api, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } });
    expect(created.status()).toBe(201);
    role = (await created.json()).data.id as string;
    for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const) {
      expect((await owner.request.post(`${api}/${role}${suffix}`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
    }
  }
  // A new link for the same person starts their next attempt.
  const invited = again ? await owner.request.post(`${api}/${role}/candidates/${again.candidateId}/invitations`, { headers, data: {} })
    : await owner.request.post(`${api}/${role}/candidates`, { headers, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
  expect(invited.status()).toBe(201);
  const { url, candidateId } = (await invited.json()).data;
  const token = new URL(url).pathname.split('/').at(-1)!;
  const opened = await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers, data: { action: 'open', token } });
  const { sessionId, disclosure } = (await opened.json()).data;
  expect((await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers,
    data: { action: 'accept', token, sessionId, version: disclosure.version, recording: true, processing: true } })).ok()).toBe(true);
  expect((await candidate.request.post(`${baseURL}/api/v1/candidate/resume?token=${token}`,
    { headers: { ...headers, 'Content-Type': 'application/pdf' }, data: resumePdf() })).ok()).toBe(true);
  return { role, token, url: url as string, candidateId: candidateId as string, sessionId: sessionId as string, room: `int-${sessionId}` };
}

// The dev server can send a hot reload at any moment, which redraws the server page under the room.
// A built app has none, so these tests drop that one message.
export const withoutHotReload = (context: BrowserContext) => context.routeWebSocket(/webpack-hmr/, socket => {
  socket.connectToServer().onMessage(message => {
    if (!message.toString().includes('serverComponentChanges')) socket.send(message);
  });
});

// Closes a test's browser windows. A window that still holds a call connection has been seen to
// never finish closing in CI, after every check had passed; the worker's browser is closed at the
// end of the run either way, so give each window a limited time instead of failing the test on it.
export async function closeAll(...contexts: (Pick<BrowserContext, 'close'> | undefined)[]) {
  for (const context of contexts) {
    await Promise.race([context?.close().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 15_000))]);
  }
}
