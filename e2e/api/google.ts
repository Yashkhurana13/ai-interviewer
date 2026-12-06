import type { Page } from '@playwright/test';

export async function signInWithGoogle(page: Page, email = 'owner@example.test', verified = true, subject?: string) {
  // The browser follows Google's redirect. Token exchange and OIDC validation stay in Auth.js.
  await page.route('https://accounts.google.com/o/oauth2/v2/auth**', async route => {
    const url = new URL(route.request().url());
    const callback = new URL(url.searchParams.get('redirect_uri')!);
    callback.searchParams.set('state', url.searchParams.get('state')!);
    callback.searchParams.set('code', Buffer.from(JSON.stringify({ email, verified, sub: subject,
      nonce: url.searchParams.get('nonce'), challenge: url.searchParams.get('code_challenge') })).toString('base64url'));
    await route.fulfill({ status: 302, headers: { location: callback.href } });
  });
  const callback = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/callback/google', { timeout: 30000 });
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await callback;
  try { await page.waitForURL(url => url.pathname === '/sign-in'); }
  catch (error) { throw new Error(`Google redirect stopped at ${new URL(page.url()).origin}${new URL(page.url()).pathname}`, { cause: error }); }
}
