import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/base';
import { signInWithGoogle } from '../api/google';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Gate: browser owns Google callback, visible states, theme, keyboard and sign-out.
// Regression: callback never completes, denied account receives a session, or controls cannot be reached.
// New, closest none. API access.test.ts owns membership rules; this file owns browser cookie and UI lifecycle.
// The initial theme label also guards the server-to-browser handoff: dark mode must not retain a light-mode label.
// No production seam. The only mock is Google HTTP.
for (const theme of ['light', 'dark'] as const) {
  test(`The Build now sign-in works in ${theme} with keyboard access and clear errors`, async ({ page, app }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${app.baseURL}/sign-in`);
    await expect(page.getByRole('heading', { name: 'Sign in to PROTO test organisation' })).toBeVisible();
    await expect(page.getByText(/Continue as/)).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: /Switch to/ })).toBeFocused();
    await expect(page.getByRole('button', { name: `Switch to ${theme === 'light' ? 'dark' : 'light'} theme` })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: `Switch to ${theme} theme` })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: `Switch to ${theme === 'light' ? 'dark' : 'light'} theme` })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeFocused();
    const violations = (await new AxeBuilder({ page }).analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));
    expect(violations).toEqual([]);
    await signInWithGoogle(page);
    await expect(page.getByRole('heading', { name: 'Signed in to PROTO test organisation' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    await signInWithGoogle(page, 'unlisted@example.test');
    await expect(page.getByRole('alert').filter({ hasText: 'Ask your organisation admin for access' })).toBeVisible();
    expect((await page.request.get(`${app.baseURL}/api/v1/account`)).status()).toBe(401);
    await signInWithGoogle(page, 'owner@example.test', false);
    await expect(page.getByRole('alert').filter({ hasText: 'Ask your organisation admin for access' })).toBeVisible();
    await signInWithGoogle(page, 'owner@example.test', true, 'a-different-google-subject');
    await expect(page.getByRole('alert').filter({ hasText: 'Ask your organisation admin for access' })).toBeVisible();
    await page.goto(`${app.baseURL}/api/auth/callback/google?code=forged&state=forged`);
    await expect(page.getByRole('alert').filter({ hasText: 'Try Google sign-in again' })).toBeVisible();
    expect((await page.request.get(`${app.baseURL}/api/v1/account`)).status()).toBe(401);
    await page.goto(`${app.baseURL}/sign-in?error=OAuthCallbackError`);
    await expect(page.getByRole('alert').filter({ hasText: 'Try Google sign-in again' })).toBeVisible();
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.context().setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeDisabled();
    await page.context().setOffline(false);
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
  });
}
test('Sign-in screen matches its route in both themes', async ({ page, app }) => {
  await page.goto(app.baseURL);
  await checkScreen(page, { name: 'Sign in', path: '/sign-in' });
});
test('Permitted Google state survives reload and sign-out clears it', async ({ browser, app, ownerState }) => {
  const context = await browser.newContext({ storageState: ownerState });
  try {
    const page = await context.newPage();
    await page.goto(`${app.baseURL}/sign-in`);
    await expect(page.getByText('owner@example.test')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    expect((await context.request.get(`${app.baseURL}/api/v1/account`)).status()).toBe(401);
  } finally { await context.close(); }
});
