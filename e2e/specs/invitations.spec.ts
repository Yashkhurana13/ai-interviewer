import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/email';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract (Scheduling, Done when 1 and 2): the owner adds a candidate by name and email, sees the
// booking email go from Queued to Not sent or Sent, retries a failed send, and the candidate opens
// the emailed link. The screen works by keyboard, in both themes, without overflow on a phone.
// Regression: an unapproved role can add candidates, a lost connection clears the entries, a failed
// send hides its reason or Retry, Retry adds a second candidate, or the emailed link does not open.
// Extends the earlier copy-link journey, which stopped at the copied link; a copied link for an
// existing candidate is still covered at the end. tests/email/delivery.test.ts owns the delivery
// rules and tests/candidates/invitations.test.ts who a link admits; this owns the browser journey.
// Real app, database and job endpoints; the planner and the mail service are stand-ins (fixtures).
test('Add a candidate by email: status, Retry and the emailed link work in both themes with keyboard and clear errors', async ({ browser, app, ownerState, mail, sendEmails }, testInfo) => {
  const context = await browser.newContext({ storageState: ownerState, viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const issued = page.getByRole('dialog', { name: 'Invite link created', exact: true });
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
    const form = page.getByRole('region', { name: 'Add a candidate', exact: true });
    const name = form.getByLabel('Full name', { exact: true }), email = form.getByLabel('Email', { exact: true });
    const submit = form.getByRole('button', { name: 'Send booking link', exact: true });
    await expect(submit).toBeDisabled(); await expect(name).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: 'Approve the latest plan' })).toBeVisible();
    expect((await context.request.post(api + '/plans', { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: {} })).ok()).toBe(true);
    expect((await context.request.post(api + '/plans/approve', { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: { action: 'approve', version: 1 } })).ok()).toBe(true);
    await page.reload();
    await expect(page.getByText('Add a candidate above. We email them a link to book a time', { exact: false })).toBeVisible();
    // S1 validation: an empty name and an incomplete email are both marked, with a message under each.
    await name.focus(); await page.keyboard.press('Tab');
    await expect(email).toBeFocused();
    await page.keyboard.type('meera@'); await page.keyboard.press('Enter');
    await expect(form.getByText("Enter the candidate's name.", { exact: true })).toBeVisible();
    await expect(form.getByText('Enter a valid email address.', { exact: true })).toBeVisible();
    await expect(name).toHaveAttribute('aria-invalid', 'true'); await expect(email).toHaveAttribute('aria-invalid', 'true');
    await expect(name).toBeFocused();
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`add-candidate-validation-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`add-candidate-validation-${theme}`, { path: image, contentType: 'image/png' });
    }
    await page.keyboard.type('Meera Pillai'); await page.keyboard.press('Tab');
    await email.fill('meera@example.com');
    // A lost connection keeps what was typed.
    await page.route('**/api/v1/roles/*/candidates', route => route.abort('failed'), { times: 1 });
    await page.keyboard.press('Enter');
    await expect(form.getByRole('alert')).toContainText('Check your connection');
    await expect(name).toHaveValue('Meera Pillai');
    // Pause delivery of the real response to inspect the pending state without faking the write.
    let release!: () => void;
    const delivery = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/roles/*/candidates', async route => { const response = await route.fetch({ maxRetries: 2 }); await delivery; await route.fulfill({ response }); }, { times: 1 });
    // The mail service refuses this email, so the first send fails.
    mail.mode = 'reject';
    await submit.press('Enter');
    try { await expect(form.getByRole('status')).toContainText('Adding the candidate'); await expect(submit).toBeDisabled(); }
    finally { release(); }
    await expect(form.getByRole('status')).toContainText('Meera Pillai is added. Their booking email is being sent.');
    await expect(name).toHaveValue('');
    const row = page.getByRole('row').filter({ hasText: 'meera@example.com' });
    await expect(row).toContainText('Queued'); await expect(row).toContainText('Sending now'); await expect(row).toContainText('Not booked yet');
    await expect(page.getByText('"Sent" means the mail service accepted the email.', { exact: false })).toBeVisible();
    // The list follows the send without a reload: Not sent, with the reason and Retry.
    expect(await sendEmails()).toContain('send_invite');
    await expect(row).toContainText('Not sent', { timeout: 15_000 });
    await expect(row).toContainText('The mail service rejected this address.');
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
    }
    // Retry sends the same email again: still one candidate, and the row ends on Sent.
    mail.mode = 'accept';
    await row.getByRole('button', { name: 'Retry the booking email for Meera Pillai', exact: true }).press('Enter');
    await expect(row).toContainText('Queued');
    expect(await sendEmails()).toContain('send_invite');
    await expect(row).toContainText('Sent', { timeout: 15_000 });
    await expect(row.getByRole('button', { name: /Retry/ })).toHaveCount(0);
    await expect(page.getByRole('row').filter({ hasText: 'Meera Pillai' })).toHaveCount(1);
    expect(mail.sent.filter((item: { to: string[] }) => item.to[0] === 'meera@example.com')).toHaveLength(1);
    // The candidate opens the link from the email and reaches their own interview pages.
    const original = mail.link('meera@example.com');
    expect(new URL(original).pathname).toMatch(/^\/i\/[0-9a-f-]+\.[a-f0-9]{64}$/);
    const candidate = await browser.newContext();
    try {
      const opened = await candidate.newPage();
      await opened.goto(original);
      await expect(opened.getByRole('heading', { level: 1, name: 'Hi Meera, pick a time for your interview', exact: true })).toBeVisible();
      await expect(opened.getByRole('button', { name: 'Book this time', exact: true })).toBeVisible();
    } finally { await candidate.close(); }
    // A copied link for an existing candidate still works as before, and replaces the emailed one.
    await page.reload();
    await row.getByRole('button', { name: 'New link for Meera Pillai' }).press('Enter');
    await page.getByRole('button', { name: 'Create new link', exact: true }).press('Enter');
    await expect(issued).toBeVisible();
    const replacement = await issued.getByLabel('Invite link', { exact: true }).inputValue();
    expect(replacement).not.toBe(original);
    await issued.getByRole('button', { name: 'Copy link', exact: true }).press('Enter');
    await expect(issued.getByRole('status')).toContainText('Link copied.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(replacement);
    await issued.getByRole('button', { name: 'Done', exact: true }).press('Enter');
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: 'meera@example.com' })).toHaveCount(1);
    // The emailed link is dead now, so the row no longer says Sent.
    await expect(row).toContainText('Link created'); await expect(row).toContainText('No email was sent with it.');
    await expect(row.getByText('Sent', { exact: true })).toHaveCount(0);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`candidates-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`candidates-${theme}`, { path: image, contentType: 'image/png' });
    }
    await checkScreen(page, { name: 'Role candidate list', path });
    // Roles links here to add a candidate: the name field is ready to type in.
    await page.goto(path + '?invite=1');
    await expect(name).toBeFocused();
    for (const width of [375, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await context.setOffline(true);
    await expect(page.getByRole('alert').filter({ hasText: 'You are offline.' })).toBeVisible();
    await expect(submit).toBeDisabled();
    await context.setOffline(false);
    // Extend this journey: the one-time URL must remain copyable when issuing it moves
    // its row off page 2. The original first-page case cannot expose that unmount.
    // Real APIs create the page boundary; no production seam or fake owns this behavior.
    for (let index = 0; index < 25; index++) {
      const added = await context.request.post(api + '/candidates', { headers: { Origin: app.baseURL, 'Idempotency-Key': crypto.randomUUID() }, data: { name: `Volunteer ${index}`, email: `volunteer${index}@example.com` } });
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
