import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/base';
import { signInAsOwner } from '../api/owner';
import { ownerEmail, ownerPassword } from '../fixtures/app.mjs';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract change: real env credentials replace the Google callback and its provider mocks.
// Extend this browser owner: protects theme, keyboard/errors and browser session lifecycle.
// Regression: login never reaches roles, failed input is lost, sign-out leaves access, or focus is unreachable.
// access.test.ts owns credential validation and signed-cookie security at actual HTTP endpoints.
// No production seam or provider mock; fixtures use the actual owner login and disposable Postgres.
for (const theme of ['light', 'dark'] as const) {
  test(`The Build now sign-in works in ${theme} with keyboard access and clear errors`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${app.baseURL}/roles`);
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole('heading', { name: 'Sign in to PROTO test organisation' })).toBeVisible();
    await expect(page.getByText(/Continue as|Google/)).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: `Switch to ${theme === 'light' ? 'dark' : 'light'} theme` })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: `Switch to ${theme} theme` })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Email', { exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Enter a valid email.')).toBeVisible();
    await expect(page.getByText('Enter your password.')).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toBeFocused();
    await signInAsOwner(page, 'unlisted@example.test');
    await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toHaveText('Email or password is incorrect. Check both and try again.');
    await expect(page.getByLabel('Email', { exact: true })).toHaveValue('unlisted@example.test');
    await signInAsOwner(page, ownerEmail, 'wrong-password');
    await expect(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toHaveText('Email or password is incorrect. Check both and try again.');
    const violations = (await new AxeBuilder({ page }).analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));
    expect(violations).toEqual([]);
    await signInAsOwner(page, ownerEmail, ownerPassword);
    await expect(page).toHaveURL(/\/roles$/);
    await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    expect((await page.request.get(`${app.baseURL}/api/v1/account`)).status()).toBe(401);
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    // Exercise a connection drop after the returned form is interactive; cutting the
    // connection during its initial load can prevent the offline listener loading.
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
    await page.context().setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toHaveText('You are offline. Connect to the internet to continue.');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
    await page.context().setOffline(false);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  });
}
test('Sign-in screen matches its route in both themes', async ({ page, app }) => {
  await page.goto(app.baseURL);
  await checkScreen(page, { name: 'Sign in', path: '/sign-in' });
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveClass(new RegExp(theme));
    await test.info().attach(`sign-in-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
});
test('Owner session survives reload and sign-out clears browser access', async ({ browser, app, ownerState }) => {
  const context = await browser.newContext({ storageState: ownerState });
  try {
    const page = await context.newPage();
    await page.goto(`${app.baseURL}/sign-in`);
    await expect(page).toHaveURL(/\/roles$/);
    await expect(page.getByText(ownerEmail, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    expect((await context.request.get(`${app.baseURL}/api/v1/account`)).status()).toBe(401);
    await page.goto(`${app.baseURL}/roles/new`);
    await expect(page).toHaveURL(/\/sign-in$/);
  } finally { await context.close(); }
});
