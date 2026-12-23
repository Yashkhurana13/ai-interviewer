import AxeBuilder from '@axe-core/playwright';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../fixtures/resume';
import { resumePdf } from '../fixtures/resume-data';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: a volunteer checks real browser media, hears output and practises before entry.
// Regression: capture before consent, a dead keyboard control or leaked tracks on navigation.
// New; closest resume.spec.ts ends before devices. consent.test.ts owns consent data rules.
// Hardware is the only fake: Chromium video and a Web Audio microphone signal.
// The signal avoids a macOS fake-audio driver hang; the app's analyser and output are real.
// No production seam or app API stub.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

async function observeMedia(context: BrowserContext) {
  const events: string[] = [];
  await context.exposeBinding('reportMedia', (_, event: string) => { events.push(event); });
  await context.addInitScript(() => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    Object.assign(window, { mediaFailure: '', deviceStream: null });
    navigator.mediaDevices.getUserMedia = async constraints => {
      const state = window as typeof window & { mediaFailure: string; deviceStream: MediaStream; reportMedia: (event: string) => Promise<void> };
      await state.reportMedia('capture');
      if (state.mediaFailure) throw new DOMException('Hardware unavailable', state.mediaFailure);
      const stream = await native({ ...constraints, audio: false });
      const input = new AudioContext(), tone = input.createOscillator(), output = input.createMediaStreamDestination();
      tone.connect(output); tone.start(); await input.resume();
      stream.addTrack(output.stream.getAudioTracks()[0]);
      state.deviceStream = stream;
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          stop();
          if (track.kind === 'audio') { tone.stop(); void input.close(); }
          // A binding can lose its message during reload. Persist only hardware states synchronously.
          const stopped = JSON.parse(sessionStorage.getItem('deviceStops') ?? '[]');
          stopped.push(track.kind + ':' + track.readyState);
          sessionStorage.setItem('deviceStops', JSON.stringify(stopped));
        };
      }
      return stream;
    };
  });
  return events;
}

async function stoppedTracks(page: Page): Promise<string[]> {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem('deviceStops') ?? '[]'));
}

async function invitation(owner: BrowserContext, baseURL: string) {
  const api = baseURL + '/api/v1/roles', headers = { Origin: baseURL };
  const response = await owner.request.post(api, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } });
  expect(response.status()).toBe(201);
  const id = (await response.json()).data.id;
  for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const) {
    expect((await owner.request.post(`${api}/${id}${suffix}`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
  }
  const invite = await owner.request.post(`${api}/${id}/candidates`, { headers, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
  expect(invite.status()).toBe(201);
  return (await invite.json()).data.url as string;
}

async function consentAndResume(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole('checkbox', { name: 'I agree to be recorded (audio, video and transcript).' }).press('Space');
  await page.getByRole('checkbox', { name: /I am a volunteer/ }).press('Space');
  await page.getByRole('button', { name: 'Agree and continue', exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Continue to resume', exact: true }).click();
  // Let the full page load finish first, or the reload below can reopen the consent page.
  await expect(page.getByRole('heading', { name: 'Upload your resume', exact: true })).toBeVisible();
  // Resume's own browser spec owns its controls. Prepare T8 through the real upload API.
  const token = new URL(path).pathname.split('/').at(-1)!;
  expect((await page.request.post(new URL('/api/v1/candidate/resume', path).href + '?' + new URLSearchParams({ token }), {
    headers: { Origin: new URL(path).origin, 'Content-Type': 'application/pdf' }, data: resumePdf(),
  })).status()).toBe(200);
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Your resume is uploaded');
  await page.getByRole('link', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your camera, microphone and connection' })).toBeVisible();
}

test('Build now devices and local practice work by keyboard in both themes without saving answers', async ({ browser, app, ownerState }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  try {
    const events = await observeMedia(candidate), path = await invitation(owner, app.baseURL), page = await candidate.newPage();
    await page.goto(path + '/check');
    await expect(page.getByRole('link', { name: 'Review consent', exact: true })).toBeVisible();
    expect(events).toEqual([]);
    await consentAndResume(page, path);
    expect(events).toEqual([]); // Even accepted consent does not start capture automatically.
    await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await checkScreen(page, { name: 'Candidate device check', path: path + '/check' });
    const writes: string[] = [];
    page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url()); });
    await page.getByRole('button', { name: 'Allow camera and microphone', exact: true }).press('Enter');
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await expect(page.locator('video')).toHaveJSProperty('paused', false);
    const tone = page.getByRole('button', { name: 'Play test sound', exact: true });
    await tone.focus(); await expect(tone).toBeFocused(); await tone.press('Enter');
    await expect(page.getByRole('button', { name: 'I heard it', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'I heard it', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Answer out loud', exact: true }).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Speak now' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Finish practice', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Finish practice', exact: true }).press('Enter');
    await expect(page.getByText('Practice complete. Your answer was not recorded or sent.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Try practice again', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Finish practice', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Finish practice', exact: true }).press('Enter');
    await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeEnabled();
    expect(writes).toEqual([]); // Practice cannot create a transcript or score: it sends nothing.
    for (const theme of ['light', 'dark'] as const) {
      if (await page.locator('html').evaluate(element => element.classList.contains('dark')) !== (theme === 'dark')) {
        await page.getByRole('button', { name: `Switch to ${theme} theme`, exact: true }).click();
      }
      await expect(page.getByRole('button', { name: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`, exact: true })).toBeVisible();
      await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
      });
      expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`devices-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`devices-${theme}`, { path: image, contentType: 'image/png' });
    }
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1100 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.getByRole('button', { name: 'Start interview', exact: true }).press('Enter');
    await expect(page).toHaveURL(path + '/room'); // The room itself belongs to the next task.
    await expect.poll(() => stoppedTracks(page).then(tracks => tracks.length)).toBe(2);
    await page.goto(path + '/check');
    await page.getByRole('button', { name: 'Allow camera and microphone', exact: true }).click();
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Upload your resume', exact: true })).toBeVisible();
    await expect.poll(() => stoppedTracks(page).then(tracks => tracks.sort())).toEqual(['audio:ended', 'audio:ended', 'video:ended', 'video:ended']);
    await page.goto(path + '/check');
    await page.getByRole('button', { name: 'Allow camera and microphone', exact: true }).click();
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await page.reload();
    await expect.poll(() => stoppedTracks(page).then(tracks => tracks.length)).toBe(6);
    await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
  } finally { await candidate.close(); await owner.close(); }
});

test('Device failures have a retry and offline or withdrawn consent stops capture', async ({ browser, app, ownerState }) => {
  const owner = await browser.newContext({ storageState: ownerState }), candidate = await browser.newContext();
  try {
    const events = await observeMedia(candidate), path = await invitation(owner, app.baseURL), page = await candidate.newPage();
    await consentAndResume(page, path);
    for (const [failure, message] of [['NotAllowedError', 'Allow camera and microphone in your browser'], ['NotFoundError', 'Connect a camera and microphone'], ['NotReadableError', 'Close other apps using your camera or microphone']]) {
      await page.evaluate(failure => Object.assign(window, { mediaFailure: failure }), failure);
      await page.getByRole('button', { name: /Allow camera and microphone|Try devices again/ }).click();
      await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    }
    await page.evaluate(() => Object.assign(window, { mediaFailure: '' }));
    await page.getByRole('button', { name: 'Try devices again', exact: true }).click();
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await candidate.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await expect.poll(() => stoppedTracks(page).then(tracks => tracks.length)).toBe(2);
    await candidate.setOffline(false);
    await page.getByRole('button', { name: 'Try devices again', exact: true }).click();
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    // Use the real consent API to withdraw permission while this tab remains open.
    const token = new URL(path).pathname.split('/').at(-1)!;
    const opened = await candidate.request.post(app.baseURL + '/api/v1/candidate/consent', { headers: { Origin: app.baseURL }, data: { action: 'open', token } });
    const sessionId = (await opened.json()).data.sessionId;
    expect((await candidate.request.post(app.baseURL + '/api/v1/candidate/consent', { headers: { Origin: app.baseURL }, data: { action: 'refuse', token, sessionId } })).ok()).toBe(true);
    const calls = events.filter(event => event === 'capture').length;
    await page.getByRole('button', { name: 'Answer out loud', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Review consent' })).toBeVisible();
    await expect.poll(() => stoppedTracks(page).then(tracks => tracks.length)).toBe(4);
    expect(events.filter(event => event === 'capture')).toHaveLength(calls);
    await expect(page.getByRole('link', { name: 'Review consent', exact: true })).toBeVisible();
  } finally { await candidate.close(); await owner.close(); }
});
