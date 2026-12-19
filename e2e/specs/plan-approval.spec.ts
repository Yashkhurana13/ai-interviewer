import { createServer } from 'node:http';
import { once } from 'node:events';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect } from '../fixtures/base';
import { rubric } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

const test = base.extend({
  appEnv: [async ({}, use) => {
    const server = createServer(async (request, response) => {
      for await (const _chunk of request) { /* Consume only the external planner request. */ }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(rubric) }] } }] }));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Planner did not listen.');
      await use({ PROVIDER_PROFILE: 'dev', GEMINI_API_KEY: 'test-key', TEST_PLANNER_ORIGIN: `http://127.0.0.1:${address.port}` });
    } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }, { scope: 'worker' }],
});

// Contract: the owner can correct the plan and approve it entirely by keyboard.
// Regression: invalid controls stay hidden, dialog focus is lost, or a save resets edits.
// New; closest draft-plan.spec.ts only reads a generated draft. API approval.test.ts owns
// version/permission rules; this owns form wiring, focus, themes and rendering. No production seam.
// Extend this journey for saved-link refresh safety, long valid names and unavailable-plan
// recovery: short names and latest-only navigation did not exercise these UI failures.
test('The Build now plan editor corrects weights, budgets and rubrics and approves by keyboard', async ({ browser, app, ownerState }, testInfo) => {
  const context = await browser.newContext({ storageState: ownerState, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  try {
    await page.goto(`${app.baseURL}/roles/00000000-0000-4000-8000-000000000000/plan`);
    await expect(page.getByRole('link', { name: 'Back to Roles', exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('plan-unavailable.png'), fullPage: true });
    const role = await context.request.post(app.baseURL + '/api/v1/roles', { headers: { Origin: app.baseURL }, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable Go services.' } });
    expect(role.ok()).toBe(true);
    const id = (await role.json()).data.id;
    await page.goto(`${app.baseURL}/roles/${id}/plan`);
    await page.getByRole('button', { name: 'Generate draft' }).press('Enter');
    await expect(page.getByText('Draft · v1', { exact: true })).toBeVisible();
    const weight = page.getByLabel('Go services weight (%)');
    await weight.fill('65');
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(page.getByText('Weights must add up to 100%.', { exact: true })).toBeVisible();
    await expect(weight).toBeFocused();
    await weight.fill('60');
    await page.getByLabel('Technical minutes').fill('7');
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(page.getByText('Section times must add up to 15 minutes.', { exact: true })).toBeVisible();
    await page.getByLabel('Technical minutes').fill('6');
    const anchor = page.getByLabel('Go services score 3 · Solid');
    await anchor.fill('');
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(anchor).toBeFocused();
    await expect(page.getByText('Enter a rubric description.', { exact: true })).toBeVisible();
    await anchor.fill('Explains a tested, concrete example.');
    // A transport failure must leave the owner's entries available for a retry.
    await page.route('**/api/v1/roles/*/plans', route => route.abort('failed'), { times: 1 });
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'We could not save the plan.' })).toContainText('Check your connection and try again. Your entries are still here.');
    await expect(anchor).toHaveValue('Explains a tested, concrete example.');
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
    await expect(page.getByText('Draft · v2', { exact: true })).toBeVisible();
    const approve = page.getByRole('button', { name: 'Approve plan', exact: true });
    await approve.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Approve this plan?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden(); await expect(approve).toBeFocused();
    await approve.press('Enter');
    // Delay only delivery of the real API response; the actual endpoint still approves.
    let releaseApproval!: () => void;
    const delivery = new Promise<void>(resolve => { releaseApproval = resolve; });
    await page.route('**/plans/approve', async route => {
      const response = await route.fetch(); await delivery; await route.fulfill({ response });
    }, { times: 1 });
    await dialog.getByRole('button', { name: 'Approve version 2' }).press('Enter');
    try {
      await expect(dialog.getByRole('status')).toContainText('Approval in progress');
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    } finally { releaseApproval(); }
    await expect(page.getByText('Approved · v2', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Interview plan' })).toBeFocused();
    await page.reload();
    await expect(page.getByText('Approved · v2', { exact: true })).toBeVisible();
    await expect(anchor).toHaveValue('Explains a tested, concrete example.');
    await page.getByLabel('Go services name').fill('Go systems');
    await expect(page.getByRole('button', { name: 'Approve plan', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Save draft', exact: true }).press('Enter');
    await expect(page.getByText('Draft · v3', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Version 2 · Approved' }).press('Enter');
    await expect(page.getByLabel('Go services name')).toHaveValue('Go services');
    await expect(page.getByLabel('Go services name')).toBeDisabled();
    await page.getByRole('link', { name: 'Return to latest plan' }).press('Enter');
    await expect(page.getByText('Draft · v3', { exact: true })).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['critical', 'serious'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`plan-${scheme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`plan-${scheme}`, { path: image, contentType: 'image/png' });
    }
    await checkScreen(page, { name: 'Edit and approve interview plan', path: page.url() });
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await context.setOffline(true);
    await expect(page.getByText('You are offline.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve plan', exact: true })).toBeDisabled();
    await context.setOffline(false);
    const name = page.getByRole('textbox', { name: / name$/ }).first();
    for (const longName of ['Distributed systems reliability and scalability '.repeat(2).trim(), 'X'.repeat(120)]) {
      await name.fill(longName);
      for (const width of [375, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
    await page.screenshot({ path: testInfo.outputPath('plan-long-name.png'), fullPage: true });
    await name.fill('Go systems');
    await page.getByRole('link', { name: 'Version 3 · Draft' }).press('Enter');
    await expect(page.getByLabel('Go systems name')).toBeDisabled();
    await page.reload();
    await expect(page.getByLabel('Go systems name')).toBeDisabled();
    await page.getByRole('link', { name: 'Return to latest plan' }).press('Enter');
    await expect(page.getByLabel('Go systems name')).toBeEnabled();
  } finally { await context.close(); }
});
