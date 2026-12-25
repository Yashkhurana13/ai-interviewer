import type { BrowserContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { olderLink } from './app.mjs';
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
  const added = again ? null : await owner.request.post(`${api}/${role}/candidates`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
  if (added) expect(added.status()).toBe(201);
  // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
  const invited = await owner.request.post(`${api}/${role}/candidates/${again?.candidateId ?? (await added!.json()).data.candidateId}/invitations`, { headers, data: {} });
  expect(invited.status()).toBe(201);
  const { url, candidateId } = (await invited.json()).data;
  const token = new URL(await olderLink(baseURL, url)).pathname.split('/').at(-1)!;
  const opened = await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers, data: { action: 'open', token } });
  const { sessionId, disclosure } = (await opened.json()).data;
  expect((await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers,
    data: { action: 'accept', token, sessionId, version: disclosure.version, recording: true, processing: true } })).ok()).toBe(true);
  expect((await candidate.request.post(`${baseURL}/api/v1/candidate/resume?token=${token}`,
    { headers: { ...headers, 'Content-Type': 'application/pdf' }, data: resumePdf() })).ok()).toBe(true);
  return { role, token, url: url as string, candidateId: candidateId as string, sessionId: sessionId as string, room: `int-${sessionId}` };
}

// The dev server can tell the page to reload at any moment, for example when another page is first
// compiled, which redraws the page under the test or undoes a link it just followed. A built app has no
// such messages, so these tests drop them. The rest pass: the page needs them to become usable.
const reloads = ['sync', 'addedPage', 'removedPage', 'reloadPage', 'serverComponentChanges', 'clientChanges', 'serverOnlyChanges', 'middlewareChanges', 'building', 'built'];
export const withoutHotReload = (context: BrowserContext) => context.routeWebSocket(/_next\/(webpack-)?hmr/, page => {
  const server = page.connectToServer();
  server.onMessage(message => { if (typeof message !== 'string' || !reloads.includes(JSON.parse(message).type)) page.send(message); });
});

// Closes a test's browser windows. A window that still holds a call connection has been seen to
// never finish closing in CI, after every check had passed; the worker's browser is closed at the
// end of the run either way, so give each window a limited time instead of failing the test on it.
export async function closeAll(...contexts: (Pick<BrowserContext, 'close'> | undefined)[]) {
  for (const context of contexts) {
    await Promise.race([context?.close().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 15_000))]);
  }
}
