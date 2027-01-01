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

// Contract: refreshes keep a nonempty title; streamed metadata can briefly remove it.
// Extend this title spec: snapshots in the existing branding test miss transient blanks.
// No production seam: this page has no refresh control, so use Next's own router,
// the same router.refresh() that the waiting page calls.
test('A page that refreshes itself never loses its title', async ({ page, app }) => {
  await page.goto(app.baseURL + '/i/bad.token/wait');
  await expect(page).toHaveTitle('Your interview · Screenly');
  await expect.poll(() => page.evaluate(() => typeof (window as Window & {
    next?: { router?: { refresh: () => void } };
  }).next?.router?.refresh)).toBe('function');
  const blanks = await page.evaluate(async () => {
    const router = (window as Window & { next: { router: { refresh: () => void } } }).next.router;
    let count = 0, had = true;
    const observer = new MutationObserver(() => {
      const has = Boolean(document.title.trim());
      if (had && !has) count++;
      had = has;
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true });
    try {
      for (let n = 0; n < 100; n++) {
        router.refresh();
        await new Promise(next => setTimeout(next, 50));
      }
      await new Promise(next => setTimeout(next, 500));
      return count;
    } finally { observer.disconnect(); }
  });
  expect(blanks).toBe(0);
});
