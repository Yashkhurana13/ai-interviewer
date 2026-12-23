import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Locator, Page, WebSocketRoute } from '@playwright/test';
import { ConnectionQuality, LeaveRequest_Action, SignalResponse } from '@livekit/protocol';
import { test, expect } from '../fixtures/room';
import { resumePdf } from '../fixtures/resume-data';
import { observeMedia, stoppedTracks } from '../fixtures/media';
import { standInInterviewer } from '../fixtures/interviewer';
import { interviewPlan } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: a consented candidate with a built plan reaches the live room, the named interviewer is
// dispatched once with the pinned contract, and the candidate can mute and stop with the keyboard.
// Regression: no dispatch, a second agent after a reload, the plan reaching the browser, a clock that
// starts before the microphone works, or devices left on after the candidate stops.
// New; closest devices.spec.ts ends at the /room address. admission.test.ts owns the access rules.
// LiveKit is real. Hardware and the planner are the only fakes. Captions belong to the speaking agent.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

async function admittedCandidate(owner: BrowserContext, candidate: BrowserContext, baseURL: string) {
  const api = baseURL + '/api/v1/roles', headers = { Origin: baseURL };
  const created = await owner.request.post(api, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } });
  expect(created.status()).toBe(201);
  const role = (await created.json()).data.id;
  for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const) {
    expect((await owner.request.post(`${api}/${role}${suffix}`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
  }
  const invited = await owner.request.post(`${api}/${role}/candidates`, { headers, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
  expect(invited.status()).toBe(201);
  const { url, candidateId } = (await invited.json()).data;
  const token = new URL(url).pathname.split('/').at(-1)!;
  const opened = await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers, data: { action: 'open', token } });
  const { sessionId, disclosure } = (await opened.json()).data;
  expect((await candidate.request.post(baseURL + '/api/v1/candidate/consent', { headers,
    data: { action: 'accept', token, sessionId, version: disclosure.version, recording: true, processing: true } })).ok()).toBe(true);
  expect((await candidate.request.post(`${baseURL}/api/v1/candidate/resume?token=${token}`,
    { headers: { ...headers, 'Content-Type': 'application/pdf' }, data: resumePdf() })).ok()).toBe(true);
  return { url: url as string, candidateId: candidateId as string, sessionId: sessionId as string, room: `int-${sessionId}` };
}

// The dev server can send a hot reload at any moment, which redraws the server page under the room.
// A built app has none, so these tests drop that one message.
const withoutHotReload = (context: BrowserContext) => context.routeWebSocket(/webpack-hmr/, socket => {
  socket.connectToServer().onMessage(message => {
    if (!message.toString().includes('serverComponentChanges')) socket.send(message);
  });
});

async function noSeriousViolations(page: Page) {
  await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
}

// Reaches a control the way a keyboard user does, so a control outside the Tab order fails.
async function tabTo(page: Page, control: Locator) {
  for (let presses = 0; presses < 20; presses++) {
    await page.keyboard.press('Tab');
    if (await control.evaluate(element => element === document.activeElement)) return;
  }
  throw new Error('Tab never reached the control.');
}

test('Build now interview room joins once, dispatches the interviewer and stops by keyboard', async ({ browser, app, ownerState, livekit, buildPlans }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await withoutHotReload(candidate);
    await observeMedia(candidate);
    const { url, candidateId, sessionId, room } = await admittedCandidate(owner, candidate, app.baseURL);
    const page = await candidate.newPage();
    // Everything the candidate's browser receives: the plan and the agent token must never be in it.
    const received: string[] = [];
    page.on('websocket', socket => socket.on('framereceived', frame => received.push(frame.payload.toString())));
    page.on('response', response => { if (response.url().includes('/api/')) void response.text().then(text => received.push(text)).catch(() => {}); });
    const dispatched = async () => (await livekit.dispatches.listDispatch(room)).filter(item => item.agentName === 'interviewer');
    const present = async () => (await livekit.rooms.listParticipants(room)).map(item => item.identity);

    // The plan job has not run yet: the room waits, and nothing is started.
    await page.goto(url + '/room');
    await expect(page.getByRole('status').filter({ hasText: 'still being prepared' })).toBeVisible();
    expect(await livekit.rooms.listRooms([room])).toEqual([]);
    await buildPlans();
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Live interview', exact: true })).toBeAttached();
    await expect(page.getByRole('timer')).toHaveText(/00:\d\d \/ 15:00/);
    await expect(page.getByText('Connection good', { exact: true })).toBeVisible();
    await expect(page.getByText('Intro · now', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Your camera', { exact: true })).toHaveJSProperty('paused', false);
    await expect.poll(present).toEqual([`cand-${candidateId}`]);
    await expect.poll(async () => (await livekit.rooms.listParticipants(room))[0].tracks.length).toBe(2);

    const dispatches = await dispatched();
    expect(dispatches).toHaveLength(1);
    const dispatch = JSON.parse(dispatches[0].metadata);
    // T13's own validator accepts what the real server holds.
    execFileSync('uv', ['run', '--frozen', '--directory', 'apps/agent', 'python', '-c',
      'import json,sys; from interviewer.contracts import validate; validate("dispatch", json.load(sys.stdin))'],
      { input: dispatches[0].metadata, stdio: ['pipe', 'pipe', 'pipe'] });
    expect(dispatch).toMatchObject({ sessionId, roomName: room, candidate: { firstName: 'Meera' },
      role: { title: 'Backend Engineer', jobDescription: 'Build reliable services.' }, plan: interviewPlan,
      closingMinutes: 2, profile: 'dev', endPushUrl: `${app.baseURL}/api/internal/interviews/${sessionId}/end` });
    expect(dispatch.resumeSummary.text).toContain('Meera Pillai - Backend Engineer');
    expect(Math.abs(Date.parse(dispatch.endAt) - Date.now() - 900_000)).toBeLessThan(120_000);

    // Repeat and moment need the interviewer in the room.
    await expect(page.getByRole('button', { name: 'Repeat the question', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'I need a moment', exact: true })).toBeDisabled();
    const mute = page.getByRole('button', { name: 'Mute', exact: true });
    await tabTo(page, mute); await page.keyboard.press('Space');
    const unmute = page.getByRole('button', { name: 'Unmute', exact: true });
    await expect(unmute).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: 'Your microphone is muted' })).toBeVisible();
    await expect.poll(async () => (await livekit.rooms.listParticipants(room))[0].tracks.some(track => track.muted)).toBe(true);
    await unmute.press('Enter');
    await expect.poll(async () => (await livekit.rooms.listParticipants(room))[0].tracks.some(track => track.muted)).toBe(false);

    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    await expect.poll(present).toEqual([`cand-${candidateId}`]);
    expect((await dispatched()).map(item => item.id)).toEqual([dispatches[0].id]);

    await candidate.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await candidate.setOffline(false);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toHaveCount(0);

    for (const theme of ['light', 'dark'] as const) {
      if (await page.locator('html').evaluate(element => element.classList.contains('dark')) !== (theme === 'dark')) {
        await page.getByRole('button', { name: `Switch to ${theme} theme`, exact: true }).click();
      }
      await noSeriousViolations(page);
      const image = testInfo.outputPath(`room-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`room-${theme}`, { path: image, contentType: 'image/png' });
    }
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await checkScreen(page, { name: 'Candidate interview room', path: url + '/room' });
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();

    const end = page.getByRole('button', { name: 'End interview', exact: true });
    await tabTo(page, end); await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'End the interview?' });
    await expect(dialog.getByRole('button', { name: 'Keep going', exact: true })).toBeFocused();
    await noSeriousViolations(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(end).toBeFocused();
    const seen = (await page.content()) + received.join('');
    expect(seen).not.toContain(interviewPlan.topics[0].openingQuestion);
    expect(seen).not.toContain(dispatch.agentToken);
    expect(received.length).toBeGreaterThan(1);

    await end.press('Enter');
    const before = (await stoppedTracks(page)).length;
    await tabTo(page, dialog.getByRole('button', { name: 'End interview', exact: true }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'You ended the interview', exact: true })).toBeVisible();
    await expect.poll(async () => (await stoppedTracks(page)).slice(before).sort()).toEqual(['audio:ended', 'video:ended']);
    await expect.poll(() => livekit.rooms.listRooms([room])).toEqual([]);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'This interview has ended', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'owner@example.test' })).toBeVisible();
  } finally { await candidate.close(); await owner.close(); }
});

test('Blocked devices, an unreachable room, a second tab and withdrawn consent each leave a clear way on', async ({ browser, app, ownerState, livekit, buildPlans }) => {
  const owner = await browser.newContext({ storageState: ownerState }), candidate = await browser.newContext();
  try {
    await withoutHotReload(candidate);
    const media = await observeMedia(candidate);
    // Each tab starts with a blocked microphone until the test allows it.
    await candidate.addInitScript(() => {
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (!sessionStorage.getItem('allowed')) throw new DOMException('Blocked', 'NotAllowedError');
        if (constraints?.video && sessionStorage.getItem('noCamera')) throw new DOMException('No camera', 'NotFoundError');
        return capture(constraints);
      };
    });
    const { url, room, sessionId } = await admittedCandidate(owner, candidate, app.baseURL);
    await buildPlans();
    const page = await candidate.newPage();
    let roomServerDown = false;
    await page.routeWebSocket(/\/rtc/, socket => { if (roomServerDown) void socket.close(); else socket.connectToServer(); });
    await page.goto(url + '/room');
    await expect(page.getByRole('alert').filter({ hasText: 'Allow your microphone' })).toBeVisible();
    expect(await livekit.rooms.listRooms([room])).toEqual([]);
    await page.evaluate(() => { sessionStorage.setItem('allowed', '1'); sessionStorage.setItem('noCamera', '1'); });
    // A room that cannot be reached says so, and leaves a way to try again.
    roomServerDown = true;
    await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'could not connect to the interview room' })).toBeVisible({ timeout: 60_000 });
    roomServerDown = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    await expect(page.getByText('Your camera is not available. The interview continues with audio only.')).toBeVisible();
    await expect.poll(async () => (await livekit.rooms.listParticipants(room))[0]?.tracks.length).toBe(1);

    const stops = (await stoppedTracks(page)).length;
    const second = await candidate.newPage();
    await second.addInitScript(() => sessionStorage.setItem('allowed', '1'));
    await second.goto(url + '/room');
    await expect(second.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'This interview is open in another tab', exact: true })).toBeVisible();
    await expect.poll(async () => (await stoppedTracks(page)).slice(stops)).toContain('audio:ended');

    // Consent withdrawn elsewhere: this tab leaves without being touched, and retrying opens no device.
    expect((await candidate.request.post(app.baseURL + '/api/v1/candidate/consent', { headers: { Origin: app.baseURL },
      data: { action: 'refuse', token: url.split('/').at(-1), sessionId } })).ok()).toBe(true);
    const refused = second.getByRole('alert').filter({ hasText: 'Review consent' });
    await expect(refused).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => livekit.rooms.listRooms([room])).toEqual([]);
    const captured = media.length;
    const checked = second.waitForResponse(response => response.url().includes('/api/v1/candidate/consent'));
    await second.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    expect((await checked).status()).toBe(403);
    await expect(refused).toBeVisible();
    await expect(second.getByRole('link', { name: 'Review consent', exact: true })).toBeVisible();
    expect(media.length).toBe(captured);
  } finally { await candidate.close(); await owner.close(); }
});

test('Build now interview room keeps working on a slow or weak connection and after a failed stop', async ({ browser, app, ownerState, livekit, buildPlans }) => {
  const owner = await browser.newContext({ storageState: ownerState }), candidate = await browser.newContext();
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    await withoutHotReload(candidate);
    const media = await observeMedia(candidate);
    const { url, candidateId, room } = await admittedCandidate(owner, candidate, app.baseURL);
    await buildPlans();
    const page = await candidate.newPage();
    // The signal connection is real. The test only makes it slow or broken, and says what
    // LiveKit would say about the candidate's connection.
    const signal = { delay: 6000, down: false, poorFromStart: false, socket: undefined as WebSocketRoute | undefined };
    await page.routeWebSocket(/\/rtc/, async socket => {
      if (signal.down) return void socket.close();
      // A slow network, not a wait for a condition.
      if (signal.delay) await new Promise(resolve => setTimeout(resolve, signal.delay));
      signal.socket = socket;
      const server = socket.connectToServer();
      server.onMessage(message => {
        const said = typeof message === 'string' ? undefined : SignalResponse.fromBinary(message).message;
        if (said?.case === 'connectionQuality') return;
        socket.send(message);
        // A weak line, reported as soon as the room is joined: before any camera is published.
        if (said?.case === 'join' && signal.poorFromStart) socket.send(report(said.value.participant!.sid, ConnectionQuality.POOR));
      });
    });
    const report = (participantSid: string, value: ConnectionQuality) => Buffer.from(new SignalResponse({ message: { case: 'connectionQuality',
      value: { updates: [{ participantSid, quality: value, score: 1 }] } } }).toBinary());
    const quality = async (value: ConnectionQuality) => signal.socket!.send(
      report((await livekit.rooms.listParticipants(room)).find(item => item.identity === `cand-${candidateId}`)!.sid, value));
    await page.goto(url + '/room');
    const waiting = page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' });
    await expect(waiting).toBeVisible({ timeout: 60_000 });

    // The clock follows the server's deadline, although connecting took seconds.
    const dispatch = (await livekit.dispatches.listDispatch(room)).find(item => item.agentName === 'interviewer')!;
    const startedAt = Date.parse(JSON.parse(dispatch.metadata).endAt) - 900_000;
    await expect.poll(async () => {
      const [minutes, seconds] = (await page.getByRole('timer').textContent())!.split(' / ')[0].split(':').map(Number);
      return (Date.now() - startedAt) / 1000 - (minutes * 60 + seconds);
    }).toBeLessThan(3);
    signal.delay = 0;

    // The interviewer is heard, and is still heard after a rejoin that finds it already speaking.
    interviewer = await standInInterviewer(browser, app.baseURL, livekit, room);
    const sound = page.locator('audio');
    await expect(sound).toHaveJSProperty('paused', false);
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'Listening' })).toBeVisible();
    await expect(sound).toHaveCount(1);
    await expect(sound).toHaveJSProperty('paused', false);

    const repeat = page.getByRole('button', { name: 'Repeat the question', exact: true });
    const moment = page.getByRole('button', { name: 'I need a moment', exact: true });
    await repeat.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'You asked for the question again.' })).toBeVisible();
    await expect.poll(interviewer.received).toEqual(['interview.control {"type":"repeat"}']);
    // A request that cannot be sent says so instead of claiming it arrived.
    await page.evaluate(() => {
      const send = RTCDataChannel.prototype.send;
      Object.assign(window, { restoreSend: () => { RTCDataChannel.prototype.send = send; } });
      RTCDataChannel.prototype.send = () => { throw new Error('Send failed'); };
    });
    await moment.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'did not get your request. Try again.' })).toBeVisible();
    await page.evaluate(() => (window as unknown as { restoreSend: () => void }).restoreSend());

    // Weak broadband: a smaller picture first, restored if the connection recovers.
    const camera = page.getByLabel('Your camera', { exact: true });
    const width = () => camera.evaluate((video: HTMLVideoElement) => video.videoWidth);
    await expect.poll(width).toBeGreaterThan(320);
    await quality(ConnectionQuality.POOR);
    await expect(page.getByText('Connection weak', { exact: true })).toBeVisible();
    await expect.poll(width).toBeLessThanOrEqual(320);
    await quality(ConnectionQuality.GOOD);
    await expect.poll(width).toBeGreaterThan(320);
    // Still weak: the video stops and the voice goes on.
    await quality(ConnectionQuality.POOR);
    await expect(page.getByRole('alert').filter({ hasText: 'your video is off. The interview continues with audio only.' })).toBeVisible({ timeout: 30_000 });
    await expect(camera).toHaveCount(0);
    await expect.poll(async () => (await livekit.rooms.listParticipants(room)).find(item => item.identity === `cand-${candidateId}`)?.tracks.length).toBe(1);
    expect(await stoppedTracks(page)).toContain('video:ended');

    // While reconnecting, the buttons cannot promise a request that nobody gets.
    await expect(repeat).toBeEnabled();
    signal.down = true;
    signal.socket!.send(Buffer.from(new SignalResponse({ message: { case: 'leave', value: { action: LeaveRequest_Action.RECONNECT } } }).toBinary()));
    await expect(page.getByText('Reconnecting…', { exact: true })).toBeVisible();
    await expect(repeat).toBeDisabled();
    await expect(moment).toBeDisabled();
    signal.down = false;
    await expect(repeat).toBeEnabled({ timeout: 60_000 });

    // A dropped signal alone, with the media still up, is a reconnect too.
    signal.down = true;
    await signal.socket!.close();
    await expect(page.getByText('Reconnecting…', { exact: true })).toBeVisible();
    await expect(repeat).toBeDisabled();
    await expect(moment).toBeDisabled();
    signal.down = false;
    await expect(repeat).toBeEnabled({ timeout: 60_000 });

    // Poor quality that arrives before the camera is published still ends in audio only.
    signal.poorFromStart = true;
    await page.reload();
    await expect(page.getByRole('alert').filter({ hasText: 'your video is off' })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText('Connection weak', { exact: true })).toBeVisible();
    signal.poorFromStart = false;
    await page.reload();
    await expect(camera).toBeVisible();

    // One failed permission check does not end the call. A check that keeps failing stops capture.
    let failures = 1, checks = 0;
    await page.route('**/api/v1/candidate/consent?**', route => {
      checks++;
      return failures-- > 0 ? route.fulfill({ status: 503 }) : route.continue();
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => checks).toBe(2);
    await expect(repeat).toBeEnabled();
    failures = Infinity;
    const stops = (await stoppedTracks(page)).length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const unconfirmed = page.getByRole('alert').filter({ hasText: 'We could not check your permission' });
    await expect(unconfirmed).toBeVisible();
    await expect.poll(async () => (await stoppedTracks(page)).slice(stops).sort()).toEqual(['audio:ended', 'video:ended']);
    await expect.poll(async () => (await livekit.rooms.listParticipants(room)).map(item => item.identity)).toEqual(['agent-stand-in']);
    const capturedUnconfirmed = media.length;
    await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(unconfirmed).toBeVisible();
    expect(media.length).toBe(capturedUnconfirmed);
    failures = 0;
    await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(repeat).toBeEnabled();

    // A stop that fails can still be finished after a reload, with the devices off.
    let fail = true;
    await page.route('**/api/v1/candidate/session', route => fail && route.request().postDataJSON().action === 'leave'
      ? route.fulfill({ status: 502, json: { success: false, data: null, error: { message: 'We could not reach the interview room. Try again in a moment.' } } })
      : route.continue());
    await page.getByRole('button', { name: 'End interview', exact: true }).press('Enter');
    await tabTo(page, page.getByRole('dialog').getByRole('button', { name: 'End interview', exact: true }));
    await page.keyboard.press('Enter');
    const unfinished = page.getByRole('heading', { name: 'We could not end your interview', exact: true });
    await expect(unfinished).toBeVisible();
    const captured = media.length;
    await page.reload();
    await expect(unfinished).toBeVisible();
    expect(media.length).toBe(captured);
    fail = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: 'You ended the interview', exact: true })).toBeVisible();
    await expect.poll(() => livekit.rooms.listRooms([room])).toEqual([]);
  } finally { await interviewer?.close(); await candidate.close(); await owner.close(); }
});
