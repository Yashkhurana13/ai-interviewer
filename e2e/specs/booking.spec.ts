import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/email';
import { checkScreen } from '../../.forge/design/render-check.mjs';

test.use({ timezoneId: 'America/New_York' });
// Contract (Scheduling, Done when 1 and 3): from the invitation email a candidate in New York sees free times
// on their own clock, changes the zone, books by keyboard, finds the booking again after a reload and
// continues to consent, which shows the booked time. Taken times, no free times and bad links are explained.
// Regression: times shown in the server's zone; a zone change moves the instant that is booked; a taken time
// looks booked; the booking is lost on reload; the emailed link skips booking; times of another week stay
// bookable after paging; an expired link reads as a wrong one.
// New; closest invitations.spec.ts stops at opening the emailed link. tests/scheduling/booking.test.ts owns
// capacity and races; this owns the browser journey. Real app and database; planner and mail are stand-ins.
test('Book a time from the invitation email in another time zone and continue to consent', async ({ browser, app, ownerState, mail, sendEmails, environment }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/New_York' });
  try {
    const api = app.baseURL + '/api/v1/roles', headers = { Origin: app.baseURL };
    const id = (await (await owner.request.post(api, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } })).json()).data.id;
    for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const)
      expect((await owner.request.post(`${api}/${id}${suffix}`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data })).ok()).toBe(true);
    const invite = async (name: string) => {
      const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`;
      expect((await owner.request.post(`${api}/${id}/candidates`, { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { name: `${name} Pillai`, email } })).status()).toBe(201);
      await sendEmails();
      return { email, link: mail.link(email) as string };
    };
    const { link, email } = await invite('Meera'), rival = await invite('Arjun');
    const accessible = async (page: Page, name: string) => {
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
        const image = testInfo.outputPath(`${name}-${theme}.png`);
        await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`${name}-${theme}`, { path: image, contentType: 'image/png' });
      }
      for (const width of [375, 390, 768]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
      await page.setViewportSize({ width: 1440, height: 900 });
    };

    // React asks twice in development, so stand-ins stay until they are removed.
    // The free times are held back so the loading state can be seen. Then the server's answer goes through.
    const page = await candidate.newPage();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/candidate/slots?*', async route => { await held; await route.continue(); });
    await page.goto(link);
    await expect(page).toHaveURL(link + '/book');
    await expect(page.getByRole('heading', { name: 'Hi Meera, pick a time for your interview', exact: true })).toBeVisible();
    await expect(page.getByText('Finding free times…', { exact: true })).toBeVisible();
    // The zone can be changed while the times load. Search finds it by city, by keyboard.
    const zone = page.getByRole('button', { name: 'Change time zone', exact: true });
    const chooseZone = async (search: string, option: RegExp) => {
      await zone.press('Enter');
      const input = page.getByRole('combobox', { name: 'Search time zones', exact: true });
      await expect(input).toBeFocused();
      await expect(page.getByRole('option').first()).toHaveAccessibleName(/^America\/New York/);
      await input.fill(search);
      await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName(option);
      await input.press('Enter'); await expect(input).toHaveCount(0); await expect(zone).toBeFocused();
    };
    await zone.press('Enter'); await expect(page.getByRole('dialog', { name: 'Change time zone', exact: true })).toBeVisible();
    await accessible(page, 'booking-zones');
    await page.keyboard.press('Escape'); await expect(zone).toBeFocused();
    await chooseZone('kolkata', /^Asia\/Kolkata/);
    await expect(page.getByRole('region', { name: 'Time zone', exact: true })).toContainText('India');
    await chooseZone('new york', /^America\/New York/);
    release();
    await expect(page.getByText('Picked from your browser', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Time zone', exact: true })).toContainText('Eastern');
    await expect(page.locator('li[aria-current=step]')).toContainText('Book a time');

    const day = page.getByRole('group', { name: 'Day', exact: true }), times = page.getByRole('radio'), book = page.getByRole('button', { name: 'Book this time', exact: true });
    await book.press('Enter');
    await expect(page.getByText('Pick a start time first.', { exact: true })).toBeVisible();
    await expect(times.first()).toBeFocused();
    await accessible(page, 'booking');
    await checkScreen(page, { name: 'Book a time', path: link + '/book' });

    // Next week, by keyboard. The times shown belong to that week at once, and a time picked before is dropped.
    await times.first().press('Space'); await expect(times.first()).toBeChecked();
    const earlier = await times.first().inputValue();
    await page.getByRole('button', { name: 'Next week', exact: true }).press('Enter');
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(page.locator(`input[name=start][value="${earlier}"]`)).toHaveCount(0);
    await expect(page.getByText('No time picked yet', { exact: true })).toBeVisible();
    const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' }).format(new Date(await times.first().inputValue()));
    await expect(day.locator('button[aria-pressed=true]')).toContainText(localDay);
    // The second open day, then its first time.
    const open = day.locator('button:enabled').nth(1);
    await open.press('Enter'); await expect(open).toHaveAttribute('aria-pressed', 'true');
    await times.first().press('Space');
    const start = await times.first().inputValue();
    const shown = (at: string, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
    const date = (at: string, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(new Date(at));
    const summary = page.locator('form p[aria-live=polite]');
    await expect(summary).toContainText(`${date(start, 'America/New_York')}, ${shown(start, 'America/New_York')}`);
    await expect(summary).toContainText(`${date(start, 'UTC')}, ${shown(start, 'UTC')} UTC`);
    // Another zone shows the same instant on another clock, and keeps the choice.
    await chooseZone('london', /^Europe\/London/);
    await expect(summary).toContainText(`${date(start, 'Europe/London')}, ${shown(start, 'Europe/London')}`);
    await expect(page.locator(`input[name=start][value="${start}"]`)).toBeChecked();
    await chooseZone('new york', /^America\/New York/);

    // Someone else books that time first. Nothing is booked here, and the time leaves the list.
    const rivalToken = new URL(rival.link).pathname.split('/').at(-1)!;
    expect((await owner.request.post(app.baseURL + '/api/v1/candidate/booking', { headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { token: rivalToken, start, timeZone: 'Asia/Kolkata' } })).status()).toBe(201);
    await book.press('Enter');
    const taken = page.getByRole('alert').filter({ hasText: 'That time was just booked by someone else' });
    await expect(taken).toContainText('Nothing was booked for you.'); await expect(taken).toBeFocused();
    await expect(page.locator(`input[name=start][value="${start}"]`)).toHaveCount(0);
    await accessible(page, 'booking-taken');

    // A lost connection keeps the choice. The next press books it.
    await times.first().press('Space');
    const final = await times.first().inputValue();
    await page.route('**/api/v1/candidate/booking', route => route.abort('failed'), { times: 1 });
    await book.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Check your connection' })).toBeVisible();
    await expect(times.first()).toBeChecked();
    await book.press('Enter');
    const booked = page.getByRole('heading', { name: 'Your interview is booked', exact: true });
    await expect(booked).toBeVisible(); await expect(booked).toBeFocused();
    const local = `${date(final, 'America/New_York')}, ${shown(final, 'America/New_York')}`;
    await expect(page.getByRole('region', { name: 'Your time', exact: true })).toContainText(local);
    await expect(page.getByText(`We are sending a confirmation to ${email}.`, { exact: false })).toBeVisible();
    expect(await sendEmails()).toContain('send_booking_confirmation');
    await expect(page.getByText(`We emailed a confirmation to ${email}`, { exact: false })).toBeVisible({ timeout: 15_000 });
    expect(mail.sent.findLast((item: { to: string[] }) => item.to[0] === email).text).toContain(local);
    await accessible(page, 'booking-confirmed');

    // The booking is saved: the emailed link leads on to consent, which shows the time.
    await page.goto(link + '/book'); await expect(booked).toBeVisible();
    await page.getByRole('link', { name: 'Continue to consent', exact: true }).press('Enter');
    await expect(page).toHaveURL(link);
    await expect(page.getByRole('region', { name: 'Your booked time', exact: true })).toContainText(local);
    await expect(page.locator('li[aria-current=step]')).toContainText('Consent');
    // The page writes the link's local expiry once it can be used.
    await expect(page.locator('form time')).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await checkScreen(page, { name: 'Consent for a booked interview', path: link });
    await page.getByRole('checkbox', { name: /agree to be recorded/ }).press('Space'); await page.getByRole('checkbox', { name: /I am a volunteer/ }).press('Space');
    await page.getByRole('button', { name: 'Agree and continue', exact: true }).press('Enter');
    await expect(page.getByText('Your consent is saved.', { exact: false })).toBeVisible();

    // The recruiter sees when it is, on their own clock.
    const recruiter = await owner.newPage(); await recruiter.goto(`${app.baseURL}/roles/${id}/candidates`);
    await expect(recruiter.getByRole('row').filter({ hasText: email }).locator(`time[datetime="${final}"]`)).toBeVisible();
    await recruiter.setViewportSize({ width: 768, height: 900 });
    expect(await recruiter.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    // No free times: only the server's answer is replaced, because filling two weeks would prove nothing more.
    const third = await invite('Divya'), empty = await candidate.newPage();
    await empty.route('**/api/v1/candidate/slots?*', route => route.fulfill({ json: { success: true, data: { starts: [] }, error: null } }));
    await empty.goto(third.link);
    await expect(empty.getByRole('heading', { name: 'Every interview time in the next 14 days is taken', exact: true })).toBeVisible();
    await expect(empty.getByRole('link', { name: 'Email the recruiter', exact: true })).toHaveAttribute('href', /^mailto:hiring@example\.test/);
    await accessible(empty, 'booking-no-slots');
    await empty.unroute('**/api/v1/candidate/slots?*');
    await empty.getByRole('button', { name: 'Check again', exact: true }).press('Enter');
    await expect(empty.getByRole('radio').first()).toBeVisible();

    // A link with a mistake in it says so, whichever page it opens.
    await empty.goto(third.link.slice(0, -4) + '0000');
    await expect(empty.getByRole('heading', { name: "This link doesn't open an interview", exact: true })).toBeVisible();
    await accessible(empty, 'booking-invalid-link');

    // A genuine link that ran out says so, and who can send a new one. Time is moved in the database.
    await environment.database.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval '1 minute' WHERE id=$1`, [new URL(third.link).pathname.split('/').at(-1)!.split('.')[0]]);
    await empty.goto(third.link);
    await expect(empty.getByRole('heading', { name: 'This booking link has expired', exact: true })).toBeVisible();
    await expect(empty.getByText(/Ask the recruiter at .+ for a new link\./)).toBeVisible();
    await expect(empty.getByRole('link', { name: 'Email the recruiter', exact: true })).toHaveAttribute('href', /^mailto:hiring@example\.test/);
    await accessible(empty, 'booking-expired-link');
  } finally { await candidate.close(); await owner.close(); }
});
