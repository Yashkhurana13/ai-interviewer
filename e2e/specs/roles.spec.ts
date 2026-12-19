import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/base';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: recruiters create and reload a role with keyboard access and usable shell states.
// Regression: a form drops fields, loses failed input or cannot be reached by keyboard.
// New; closest sign-in.spec.ts covers only sign-in. API test owns data/access rules.
// Extension: server-rendered controls wait for hydration so native submission cannot discard entries.
// A browser with JavaScript disabled reaches the real server-rendered form; no asset or API is faked.
// Earlier coverage started after hydration and could not catch this lifecycle gap.
// Extension: dialogs return focus to their trigger after Escape; changing themes retains form input.
// A missing Radix trigger loses keyboard position; earlier coverage checked only dismissal.
// Reuses this journey at its browser boundary, with no additional production seam.
// No production seams. The shared fixture signs in through the real owner login.
// Scheduled-check repair: wait for hydration before keyboard submission and for
// theme paint/animations before Axe snapshots colours. A class change alone
// does not mean that the button background has reached its final colour.
test('The Build now Roles screens work with keyboard access, themes and clear error states', async ({ browser, app, ownerState }) => {
  const beforeHydration = await browser.newContext({ storageState: ownerState, javaScriptEnabled: false });
  try {
    const page = await beforeHydration.newPage();
    await page.goto(`${app.baseURL}/roles/new`);
    await expect(page.getByLabel('Title', { exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Create role', exact: true })).toBeDisabled();
  } finally { await beforeHydration.close(); }
  const context = await browser.newContext({ storageState: ownerState });
  try {
    const page = await context.newPage();
    await page.goto(`${app.baseURL}/roles`);
    await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
    await expect(page.getByText('No roles yet')).toBeVisible();
    await page.getByRole('link', { name: 'New role', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: 'New role', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create role', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Create role', exact: true }).press('Enter');
    await expect(page.getByText('Enter a title.')).toBeVisible();
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
    await page.keyboard.type('Backend Engineer');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Bengaluru');
    await page.getByLabel('15 minutes · demo mode').check();
    await page.getByLabel('Job description', { exact: true }).fill('Build and maintain reliable Go services.');
    for (const theme of ['dark', 'light']) {
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Backend Engineer');
      await expect(page.getByLabel('Job description', { exact: true })).toHaveValue('Build and maintain reliable Go services.');
    }
    await page.context().setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create role', exact: true })).toBeDisabled();
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Create role', exact: true }).press('Enter');
    await expect(page).toHaveURL(/\/roles\?created=1$/);
    await expect(page.getByRole('status').filter({ hasText: 'Role created.' })).toBeVisible();
    await page.reload();
    await page.getByText('Backend Engineer', { exact: true }).click();
    await expect(page.getByText('Build and maintain reliable Go services.', { exact: true })).toBeVisible();
    await expect(page.getByText('15 min', { exact: true })).toBeVisible();
    await page.getByLabel('Filter roles').fill('No matching role');
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await expect(page.getByText('No matching roles')).toBeVisible();
    await page.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(/\/roles$/);
    await expect(page.getByRole('button', { name: 'Search roles (Ctrl K)' })).toBeEnabled();
    await page.getByRole('button', { name: 'Search roles (Ctrl K)' }).focus();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Search roles' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Search roles (Ctrl K)' })).toBeFocused();
    await page.setViewportSize({ width: 390, height: 1000 });
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.getByRole('dialog', { name: 'Navigation', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation', { name: 'Hiring' }).getByRole('link', { name: 'Roles' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+b');
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+b');
    for (const path of ['/roles', '/roles/new']) {
      await checkScreen(page, { name: path === '/roles' ? 'Roles' : 'New role', path });
      for (const theme of ['light', 'dark'] as const) {
        await page.getByLabel('Theme', { exact: true }).selectOption(theme);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /light/);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await expect.poll(() => page.evaluate(() => document.getAnimations().filter(animation => animation.playState === 'running').length),
          { message: 'Theme animations finish before the accessibility scan' }).toBe(0);
        expect((await new AxeBuilder({ page }).analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
        for (const width of [375, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 1000 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
      }
    }
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await page.goto(`${app.baseURL}/roles`);
    await expect(page).toHaveURL(/\/sign-in/);
  } finally { await context.close(); }
});
