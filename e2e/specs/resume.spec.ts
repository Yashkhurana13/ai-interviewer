import { olderLink } from '../fixtures/app.mjs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/resume';
import { resumePdf } from '../fixtures/resume-data';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: consented candidates upload by keyboard, correct PDF errors, and continue.
// Regression: a dead upload control, lost retry state or unreadable theme blocks admission.
// New; closest consent.spec.ts ends before upload. API resume.test.ts owns byte/access rules.
// No production seam: real browser, app, PDF parser, database and private object storage.
test('Build now resume upload works in both themes with correction and retry states', async ({ browser, app, ownerState }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  try {
    const api = app.baseURL + '/api/v1/roles';
    const role = await owner.request.post(api, { headers: { Origin: app.baseURL }, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } });
    expect(role.status()).toBe(201);
    const id = (await role.json()).data.id;
    for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const) {
      expect((await owner.request.post(`${api}/${id}${suffix}`, { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
    }
    const added = await owner.request.post(`${api}/${id}/candidates`, { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: { name: 'Meera Pillai', email: 'meera@example.com' } });
    // A new candidate's link goes out by email only. These tests start from a link made before booking existed; booking.spec.ts and booking.test.ts own booked ones.
    const invite = await owner.request.post(`${api}/${id}/candidates/${(await added.json()).data.candidateId}/invitations`, { headers: { Origin: app.baseURL }, data: {} });
    const path = await olderLink(app.baseURL, (await invite.json()).data.url) as string, page = await candidate.newPage();
    await page.goto(path + '/resume');
    await expect(page.getByRole('link', { name: 'Review consent', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Review consent', exact: true }).click();
    await expect(page.locator('time')).toHaveText(/^\d{4}-\d{2}-\d{2}/);
    await page.getByRole('button', { name: 'Agree and continue', exact: true }).press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Tick both' })).toBeVisible();
    await page.getByRole('checkbox', { name: 'I agree to be recorded (audio, video and transcript).' }).press('Space');
    await page.getByRole('checkbox', { name: /I am a volunteer/ }).press('Space');
    await page.getByRole('button', { name: 'Agree and continue', exact: true }).click();
    await page.getByRole('link', { name: 'Continue to resume', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Upload your resume', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
    await checkScreen(page, { name: 'Candidate resume upload', path: path + '/resume' });
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`resume-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`resume-${theme}`, { path: image, contentType: 'image/png' });
    }
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const choose = page.getByRole('button', { name: 'Choose PDF', exact: true });
    await choose.focus(); await expect(choose).toBeFocused();
    const chooser = page.waitForEvent('filechooser'); await choose.press('Enter');
    await (await chooser).setFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nbroken\n%%EOF') });
    await expect(page.getByRole('alert').filter({ hasText: 'valid PDF' })).toBeVisible();
    const input = page.getByLabel('Resume PDF', { exact: true });
    await input.setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: resumePdf('') });
    await expect(page.getByRole('alert').filter({ hasText: 'selectable text' })).toBeVisible();
    await input.setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
    await expect(page.getByRole('alert').filter({ hasText: '10 MB' })).toBeVisible();
    await page.route('**/api/v1/candidate/resume?*', route => route.abort('failed'), { times: 1 });
    await input.setInputFiles({ name: 'resume.pdf', mimeType: 'application/pdf', buffer: resumePdf() });
    await expect(page.getByRole('alert').filter({ hasText: 'Check your connection' })).toBeVisible();
    await candidate.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await candidate.setOffline(false);
    await page.getByRole('button', { name: 'Try upload again', exact: true }).press('Enter');
    await expect(page.getByRole('status')).toContainText('Your resume is uploaded');
    await page.reload();
    await expect(page.getByRole('status')).toContainText('Your resume is uploaded');
    await expect(page.getByRole('link', { name: 'Continue', exact: true })).toHaveAttribute('href', new URL(path).pathname + '/check');
    // Device check belongs to T8; prove the real navigation target without inventing that screen.
    const stranger = await browser.newContext();
    try { const denied = await stranger.newPage(); await denied.goto(path + '/resume'); await expect(denied.getByRole('heading', { name: 'This invite link is unavailable' })).toBeVisible(); }
    finally { await stranger.close(); }
  } finally { await owner.close(); await candidate.close(); }
});
