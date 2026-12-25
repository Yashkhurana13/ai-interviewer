import { olderLink } from '../fixtures/app.mjs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/planner';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: a candidate can review, refuse or accept with the keyboard in either theme,
// without device/provider traffic. Regression: capture on mount, unchecked consent or lost errors.
// New; closest invitations.spec.ts ends at copying the URL and never opens the candidate flow.
// API consent.test.ts owns identity, persisted disclosure and stale-version rules. No production seam.
test('Build now consent is accessible and precedes capture, with clear refusal and retry states', async ({ browser, app, ownerState }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await candidate.newPage();
  try {
    const api = app.baseURL + '/api/v1/roles';
    const created = await owner.request.post(api, { headers: { Origin: app.baseURL }, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } });
    expect(created.status()).toBe(201);
    const id = (await created.json()).data.id;
    for (const [path, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const) {
      expect((await owner.request.post(`${api}/${id}${path}`, { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
    }
    const added = await owner.request.post(`${api}/${id}/candidates`, { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
    // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
    const invitation = await owner.request.post(`${api}/${id}/candidates/${(await added.json()).data.candidateId}/invitations`, { headers: { Origin: app.baseURL }, data: {} });
    expect(invitation.status()).toBe(201);
    const path = await olderLink(app.baseURL, (await invitation.json()).data.url) as string;
    const traffic: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.origin !== app.baseURL || /resume|device|room|record|capture/.test(url.pathname)) traffic.push(url.origin + url.pathname);
    });
    // Observe the browser boundary; no fake grants consent or completes a session.
    await page.addInitScript(() => {
      Object.defineProperty(window, '__captureCalls', { value: [], configurable: true });
      for (const name of ['getUserMedia', 'getDisplayMedia'] as const) {
        if (navigator.mediaDevices?.[name]) navigator.mediaDevices[name] = async () => {
          (window as unknown as { __captureCalls: string[] }).__captureCalls.push(name);
          throw new Error('Capture must not start on consent.');
        };
      }
    });
    await page.goto(path);
    await expect(page.getByRole('heading', { name: /Hi Meera/ })).toBeVisible();
    await expect(page.getByText(/Google Gemini/)).toBeVisible();
    const recording = page.getByRole('checkbox', { name: 'I agree to be recorded (audio, video and transcript).' });
    const processing = page.getByRole('checkbox', { name: /I am a volunteer/ });
    const agree = page.getByRole('button', { name: 'Agree and continue', exact: true });
    await agree.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Tick both boxes' })).toBeVisible();
    await expect(recording).toBeFocused();
    await recording.press('Space'); await page.keyboard.press('Tab');
    await expect(processing).toBeFocused();
    await processing.press('Space');
    await page.route('**/api/v1/candidate/consent', route => route.abort('failed'), { times: 1 });
    await agree.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Check your connection' })).toBeVisible();
    await expect(recording).toBeChecked(); await expect(processing).toBeChecked();
    await checkScreen(page, { name: 'Candidate consent', path });
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const result = await new AxeBuilder({ page }).analyze();
      expect(result.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`consent-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`consent-${theme}`, { path: image, contentType: 'image/png' });
    }
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await candidate.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await candidate.setOffline(false);
    await page.getByRole('button', { name: 'I do not agree', exact: true }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Nothing was recorded');
    await page.getByRole('button', { name: 'Review consent', exact: true }).press('Enter');
    await expect(recording).not.toBeChecked(); await expect(processing).not.toBeChecked();
    await recording.press('Space'); await processing.press('Space');
    let release!: () => void;
    const delivery = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/candidate/consent', async route => {
      if (route.request().postDataJSON().action !== 'accept') { await route.continue(); return; }
      const response = await route.fetch({ maxRetries: 2 }); await delivery; await route.fulfill({ response });
    });
    await agree.press('Enter');
    try {
      await expect(page.getByRole('status').filter({ hasText: 'Saving your choice' })).toBeVisible();
      await expect(agree).toBeDisabled(); await expect(recording).toBeDisabled();
    } finally { release(); }
    await expect(page.getByRole('status')).toContainText('Your consent is saved');
    await expect(page.getByRole('link', { name: 'Continue to resume', exact: true })).toHaveAttribute('href', new URL(path).pathname + '/resume');
    expect(traffic).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __captureCalls: string[] }).__captureCalls)).toEqual([]);
    await page.reload();
    await expect(page.getByRole('status')).toContainText('Your consent is saved');
    const stranger = await browser.newContext();
    try {
      const denied = await stranger.newPage(); await denied.goto(path);
      await expect(denied.getByRole('heading', { name: 'This invite link is unavailable' })).toBeVisible();
      await expect(denied.getByRole('checkbox')).toHaveCount(0);
    } finally { await stranger.close(); }
  } finally { await owner.close(); await candidate.close(); }
});
