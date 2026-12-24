import { test, expect } from '../fixtures/base';

// Fix: app-name-screenly.
// Contract: the public brand and recruiter page titles use the owner's product name.
// Regression: an old product-name literal remains on one of the three screens.
// New; closest sign-in.spec.ts and roles.spec.ts exercise these journeys but do not check branding.
// Uses the real browser and existing owner session fixture; no production seam or mock.
test('Screenly names the sign-in page, recruiter sidebar and page titles', async ({ page, app, browser, ownerState }) => {
  await page.goto(`${app.baseURL}/sign-in`);
  await expect(page.getByText('Screenly', { exact: true })).toBeVisible();
  await expect(page).toHaveTitle('Sign in · Screenly');
  const context = await browser.newContext({ storageState: ownerState });
  try {
    const recruiter = await context.newPage();
    for (const [path, title] of [['/roles', 'Roles'], ['/roles/new', 'New role']]) {
      await recruiter.goto(`${app.baseURL}${path}`);
      await expect(recruiter.getByRole('link', { name: 'Screenly · Roles', exact: true })).toBeVisible();
      await expect(recruiter.getByText('Screenly', { exact: true })).toBeVisible();
      await expect(recruiter).toHaveTitle(`${title} · Screenly`);
    }
  } finally { await context.close(); }
});
