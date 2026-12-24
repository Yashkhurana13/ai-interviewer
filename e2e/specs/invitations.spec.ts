import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/planner';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: the owner adds a volunteer, copies/replaces the link and sees saved status after reload.
// Regression: unapproved roles expose creation, errors clear entries, dialog focus or copy feedback is lost.
// New; closest plan-approval.spec.ts owns plan controls, not the invitation sheet or list wiring.
// API invitations.test.ts owns security/data rules; this owns the browser journey. No production seam.
// Planner setup is reused from the shared fixture; no fake writes candidates or admits sessions.
test('Build now candidate list and expiring invite work in both themes with keyboard and clear errors', async ({ browser, app, ownerState }, testInfo) => {
  const context = await browser.newContext({ storageState: ownerState, viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  try {
    const created = await context.request.post(app.baseURL + '/api/v1/roles', { headers: { Origin: app.baseURL }, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable Go services.' } });
    expect(created.status()).toBe(201);
    const id = (await created.json()).data.id, path = `${app.baseURL}/roles/${id}/candidates`;
    const api = `${app.baseURL}/api/v1/roles/${id}`;
    await page.goto(app.baseURL + '/roles');
    // Other journeys can leave roles with the same title in this worker's database.
    await page.getByRole('link', { name: 'Candidates for Backend Engineer' })
      .and(page.locator(`[href="/roles/${id}/candidates"]`)).press('Enter');
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { name: 'No candidates yet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Invite candidate', exact: true })).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: 'Approve the latest plan' })).toBeVisible();
    // Validation and permissions are proved at HTTP in invitations.test.ts; here the UI must guide the owner.
    expect((await context.request.post(api + '/plans', { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: {} })).ok()).toBe(true);
    expect((await context.request.post(api + '/plans/approve', { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: { action: 'approve', version: 1 } })).ok()).toBe(true);
    await page.reload();
    const trigger = page.getByRole('button', { name: 'Invite candidate', exact: true });
    await trigger.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Invite a candidate', exact: true });
    await expect(sheet).toBeVisible(); await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused();
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
    await trigger.press('Enter');
    await sheet.getByRole('button', { name: 'Create invite link', exact: true }).press('Enter');
    await expect(sheet.getByText("Enter the candidate's name.", { exact: true })).toBeVisible();
    await expect(sheet.getByLabel('Name', { exact: true })).toBeFocused();
    await sheet.getByLabel('Name', { exact: true }).fill('Meera Pillai');
    await page.keyboard.press('Tab');
    await expect(sheet.getByLabel('Email', { exact: true })).toBeFocused();
    await page.keyboard.type('meera@example.com');
    await page.route('**/api/v1/roles/*/candidates', route => route.abort('failed'), { times: 1 });
    await sheet.getByRole('button', { name: 'Create invite link', exact: true }).press('Enter');
    await expect(sheet.getByRole('alert')).toContainText('Check your connection');
    await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Meera Pillai');
    // Pause delivery of the real response to inspect the pending state without faking the write.
    let release!: () => void;
    const delivery = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/roles/*/candidates', async route => { const response = await route.fetch(); await delivery; await route.fulfill({ response }); }, { times: 1 });
    await sheet.getByRole('button', { name: 'Create invite link', exact: true }).press('Enter');
    try {
      await expect(sheet.getByRole('status')).toContainText('Creating the invite link');
      await expect(sheet.getByRole('button', { name: 'Close invite' })).toBeDisabled();
      await page.keyboard.press('Escape'); await expect(sheet).toBeVisible();
    } finally { release(); }
    const issued = page.getByRole('dialog', { name: 'Invite link created', exact: true });
    await expect(issued.getByLabel('Invite link', { exact: true })).toBeFocused();
    const original = await issued.getByLabel('Invite link', { exact: true }).inputValue();
    expect(new URL(original).pathname).toMatch(/^\/i\/[0-9a-f-]+\.[a-f0-9]{64}$/);
    await issued.getByRole('button', { name: 'Copy link', exact: true }).press('Enter');
    await expect(issued.getByRole('status')).toContainText('Link copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(original);
    await issued.getByRole('button', { name: 'Done', exact: true }).press('Enter');
    await page.reload();
    const row = page.getByRole('row').filter({ hasText: 'meera@example.com' });
    await expect(row).toContainText('Link created'); await expect(row).toContainText('Not started');
    await row.getByRole('button', { name: 'New link for Meera Pillai' }).press('Enter');
    await page.getByRole('button', { name: 'Create new link', exact: true }).press('Enter');
    await expect(issued).toBeVisible();
    const replacement = await issued.getByLabel('Invite link', { exact: true }).inputValue();
    expect(replacement).not.toBe(original);
    await issued.getByRole('button', { name: 'Done', exact: true }).press('Enter');
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: 'meera@example.com' })).toHaveCount(1);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`candidates-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`candidates-${theme}`, { path: image, contentType: 'image/png' });
    }
    await checkScreen(page, { name: 'Role candidate list', path });
    await checkScreen(page, { name: 'Invite a candidate', path: path + '?invite=1' });
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`invite-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`invite-${theme}`, { path: image, contentType: 'image/png' });
    }
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.keyboard.press('Escape');
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await context.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Invite candidate', exact: true })).toBeDisabled();
    await context.setOffline(false);
    // Extend this journey: the one-time URL must remain copyable when issuing it moves
    // its row off page 2. The original first-page case cannot expose that unmount.
    // Real APIs create the page boundary; no production seam or fake owns this behavior.
    for (let index = 0; index < 25; index++) {
      const added = await context.request.post(api + '/candidates', { headers: { Origin: app.baseURL }, data: { name: `Volunteer ${index}`, email: `volunteer${index}@example.com` } });
      expect(added.status()).toBe(201);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    await page.getByRole('link', { name: 'Next', exact: true }).press('Enter');
    await expect(row).toBeVisible();
    const secondPageQuery = new URL(page.url()).search;
    await row.getByRole('button', { name: 'New link for Meera Pillai' }).press('Enter');
    await page.getByRole('button', { name: 'Create new link', exact: true }).press('Enter');
    await expect(issued.getByLabel('Invite link', { exact: true })).toBeFocused();
    const movedLink = await issued.getByLabel('Invite link', { exact: true }).inputValue();
    expect(movedLink).not.toBe(replacement);
    // The saved ordering has changed, but the sheet must survive until the owner closes it.
    const savedPage = await context.request.get(api + '/candidates' + secondPageQuery);
    expect(savedPage.ok()).toBe(true);
    expect((await savedPage.json()).data.items).toHaveLength(0);
    await expect(issued).toBeVisible();
    await issued.getByRole('button', { name: 'Copy link', exact: true }).press('Enter');
    await expect(issued.getByRole('status')).toContainText('Link copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(movedLink);
    await issued.getByRole('button', { name: 'Done', exact: true }).press('Enter');
    await expect(issued).not.toBeVisible();
    await expect(row).toHaveCount(0);
    await page.getByRole('link', { name: 'All', exact: true }).press('Enter');
    await expect(row).toContainText('Link created');
    await page.goto(`${app.baseURL}/roles/00000000-0000-4000-8000-000000000000/candidates`);
    await expect(page.getByRole('link', { name: 'Back to Roles', exact: true })).toBeVisible();
  } finally { await context.close(); }
});
