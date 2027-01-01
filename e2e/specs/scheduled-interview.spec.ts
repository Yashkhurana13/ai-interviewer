import AxeBuilder from '@axe-core/playwright';
import type { Page, Response } from '@playwright/test';
import { test, expect } from '../fixtures/room';
import { closeAll } from '../fixtures/admitted';
import { observeMedia } from '../fixtures/media';
import { planner } from '../fixtures/planner';
import { standInInterviewer } from '../fixtures/interviewer';
import { press } from '../fixtures/press';
import { resumePdf } from '../fixtures/resume-data';
import { startIn } from '../fixtures/start-in';
import { interviewPlan } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract (Scheduling, Done when 5 and 6): from the invitation email a candidate books, agrees, uploads and
// waits. Start is locked until the booked time and then unlocks by itself. Coming late, they still join
// through the device check, and the call ends at the booked end. The recruiter can read the plan meanwhile.
// A plan that failed and a missed time are explained.
// Regression: the device check or room opens early; Start needs a reload; a late candidate gets a fresh
// length; the reminder link starts at consent again; a second interviewer is called.
// New; closest booking.spec.ts ends at consent and room-entry.spec.ts starts from a link without a booking.
// Real app, storage, jobs and LiveKit. Hardware, the planner and the mail service are stand-ins.
test.use({ timezoneId: 'Asia/Kolkata', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

test('A booked interview from the email to the room, on the booked clock', async ({ browser, app, ownerState, mail, livekit, buildPlans, failingJobs, environment }, testInfo) => {
  test.setTimeout(600_000);
  const owner = await browser.newContext({ storageState: ownerState }), candidate = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Kolkata' });
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    await observeMedia(candidate);
    const headers = { Origin: app.baseURL }, keyed = () => ({ ...headers, 'Idempotency-Key': crypto.randomUUID() }), api = app.baseURL + '/api/v1';
    const role = (await (await owner.request.post(`${api}/roles`, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } })).json()).data.id;
    for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const)
      expect((await owner.request.post(`${api}/roles/${role}${suffix}`, { headers: keyed(), data })).ok()).toBe(true);
    const invite = async (name: string) => {
      const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`;
      const added = await owner.request.post(`${api}/roles/${role}/candidates`, { headers: keyed(), data: { name: `${name} Pillai`, email } });
      expect(added.status()).toBe(201); await buildPlans();
      return { email, link: mail.link(email) as string, candidateId: (await added.json()).data.candidateId as string };
    };
    const accessible = async (page: Page, name: string) => {
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
        const image = testInfo.outputPath(`${name}-${theme}.png`);
        await page.screenshot({ path: image, fullPage: true }); await testInfo.attach(`${name}-${theme}`, { path: image, contentType: 'image/png' });
      }
      for (const width of [375, 390, 768]) { await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
      await page.setViewportSize({ width: 1440, height: 900 });
    };
    const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name, exact: true });

    // Email, book, agree, upload.
    const { link, email, candidateId } = await invite('Meera'), page = await candidate.newPage();
    await page.goto(link);
    await press(page.getByRole('radio').first(), 'Space');
    await press(page.getByRole('button', { name: 'Book this time', exact: true }));
    await expect(heading(page, 'Your interview is booked')).toBeVisible();
    await press(page.getByRole('link', { name: 'Continue to consent', exact: true }));
    await expect(page.locator('form time')).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    await press(page.getByRole('checkbox', { name: /agree to be recorded/ }), 'Space'); await press(page.getByRole('checkbox', { name: /I am a volunteer/ }), 'Space');
    await press(page.getByRole('button', { name: 'Agree and continue', exact: true }));
    await press(page.getByRole('link', { name: 'Continue to resume', exact: true }));
    await expect(page.locator('li[aria-current=step]')).toContainText('Resume');
    const picker = page.waitForEvent('filechooser'); await press(page.getByRole('button', { name: 'Choose PDF', exact: true }));
    await (await picker).setFiles({ name: 'resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from(resumePdf()) });
    await expect(page.getByText('Your resume is uploaded.', { exact: true })).toBeVisible();
    await press(page.getByRole('link', { name: 'Continue', exact: true }));

    // Waiting. Nothing opens early, by any address.
    await expect(page).toHaveURL(link + '/wait');
    const start = page.getByRole('button', { name: 'Start interview', exact: true }), open = page.getByRole('link', { name: 'Start interview', exact: true });
    await expect(heading(page, /^Your interview is ready to start at \d{2}:\d{2}$/)).toBeVisible();
    await expect(start).toBeDisabled();
    // Extend this journey: axe snapshots cannot catch a title lost between refreshes.
    // Streaming metadata can remove the title until React reveals it. No production test seam.
    const refreshes: number[] = [];
    const refreshed = (response: Response) => {
      if (new URL(response.url()).pathname === new URL(link + '/wait').pathname && response.request().headers()['rsc'] === '1')
        refreshes.push(response.status());
    };
    page.on('response', refreshed);
    try {
      const blanks = await page.evaluate(async () => {
        const blanks: number[] = document.title.trim() ? [] : [performance.now()];
        const observer = new MutationObserver(() => { if (!document.title.trim()) blanks.push(performance.now()); });
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        try {
          for (let refresh = 0; refresh < 30; refresh++) {
            window.dispatchEvent(new Event('focus'));
            // Observe through React's roughly 300 ms reveal delay before the next focus.
            const began = performance.now();
            while (performance.now() - began < 350) await new Promise(requestAnimationFrame);
          }
          return blanks;
        } finally { observer.disconnect(); }
      });
      await expect.poll(() => refreshes.length).toBeGreaterThanOrEqual(30);
      expect(refreshes.every(status => status === 200)).toBe(true);
      expect(blanks, 'The title stays present during every focus refresh').toEqual([]);
      await expect(start).toBeDisabled();
    } finally { page.off('response', refreshed); }
    await expect(page.locator('li[aria-current=step]')).toContainText('Wait');
    for (const path of ['/check', '/room', '']) { await page.goto(link + path); await expect(page).toHaveURL(link + '/wait'); }
    await press(page.getByRole('link', { name: 'Review consent', exact: true }));
    await expect(page.getByText('Your consent is saved.', { exact: false })).toBeVisible();
    await buildPlans();
    const plan = await owner.newPage(); await plan.goto(`${app.baseURL}/roles/${role}/candidates/${candidateId}/plan`);
    await expect(plan.getByRole('region', { name: 'Topics, in order', exact: true }).getByRole('listitem')).toHaveCount(interviewPlan.topics.length);

    // The reminder's link comes back here. The last seconds pass, and Start unlocks without a reload.
    const { sessionId } = (await (await candidate.request.post(`${api}/candidate/consent`, { headers, data: { action: 'open', token: new URL(link).pathname.split('/').at(-1) } })).json()).data;
    const move = (minutes: number, id = sessionId as string) => startIn(environment.database, id, minutes);
    await move(9.9); await buildPlans();
    expect(mail.sent.findLast((item: { to: string[] }) => item.to[0] === email).subject).toContain('Starts in 10 minutes');
    await page.goto(mail.link(email));
    await expect(page.getByText('10 min', { exact: true })).toBeVisible();
    await accessible(page, 'wait-locked');
    await checkScreen(page, { name: 'Wait for a booked interview', path: link + '/wait' });
    // Offline, the page says so and stays, also when it would ask the server again; reconnected, it asks.
    const offline = page.getByRole('alert').filter({ hasText: 'You are offline.' });
    await candidate.setOffline(true); await expect(offline).toBeVisible();
    // A request made after the tab came back marks the moment by which the page would have asked.
    const asked: string[] = []; page.on('request', request => { asked.push(new URL(request.url()).pathname); });
    await page.evaluate(async () => {
      window.dispatchEvent(new Event('focus'));
      for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame);
      await fetch('/health').catch(() => undefined);
    });
    await expect.poll(() => asked).toContain('/health'); expect(asked).toEqual(['/health']);
    await expect(offline).toBeVisible(); await expect(page.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await candidate.setOffline(false); await expect(page.getByText('You are offline.', { exact: false })).toHaveCount(0);
    // A computer whose clock is changed does not open anything early, and does not keep Start locked either.
    const wrong = await candidate.newPage(), clock = (hours: number) => wrong.clock.setSystemTime(Date.now() + hours * 3_600_000);
    await wrong.goto(link + '/wait');
    await clock(1); await wrong.waitForTimeout(2500);
    await expect(wrong.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await wrong.reload(); await expect(wrong.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await wrong.goto(link + '/check'); await expect(wrong).toHaveURL(link + '/wait');
    await move(0.2); await page.reload(); await wrong.reload(); await clock(-1);
    await expect(start).toBeDisabled(); await expect(page.getByText('1 min', { exact: true })).toBeVisible();
    await expect(heading(page, 'Your interview is ready')).toBeVisible({ timeout: 25_000 });
    await expect(open).toBeVisible();
    await expect(wrong.getByRole('link', { name: 'Start interview', exact: true })).toBeVisible({ timeout: 25_000 }); await wrong.close();
    await accessible(page, 'wait-unlocked');

    // Three minutes late.
    await move(-3); await page.reload();
    await expect(heading(page, 'You can still join')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Time left', exact: true })).toContainText('You have 12 minutes left');
    await accessible(page, 'wait-late');
    // Thirteen minutes late, so the call reaches its end here. The room was prepared with the booked end, and the interviewer waits in it.
    const began = await move(-13); await buildPlans();
    const calls = async () => (await livekit.dispatches.listDispatch(`int-${sessionId}`)).filter(item => item.agentName === 'interviewer');
    const [call] = await calls();
    interviewer = await standInInterviewer(browser, app.baseURL, livekit, `int-${sessionId}`);
    expect(JSON.parse(call.metadata).endAt).toBe(new Date(began.getTime() + 900_000).toISOString());
    await page.reload();
    await press(open);
    await expect(page).toHaveURL(link + '/check');
    await expect(page.locator('li[aria-current=step]')).toContainText('Interview');
    await press(page.getByRole('button', { name: 'Allow camera and microphone', exact: true }));
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await press(page.getByRole('button', { name: 'Play test sound', exact: true }));
    await press(page.getByRole('button', { name: 'I heard it', exact: true }));
    await press(page.getByRole('button', { name: 'Answer out loud', exact: true }));
    await expect(page.getByRole('button', { name: 'Finish practice', exact: true })).toBeEnabled();
    await press(page.getByRole('button', { name: 'Finish practice', exact: true }));
    await press(page.getByRole('button', { name: 'Start interview', exact: true }));
    await expect(page).toHaveURL(link + '/room');
    // The clock counts to the booked end: more than thirteen minutes are already gone. No second interviewer.
    await expect(page.getByRole('timer')).toHaveText(/1[34]:\d\d \/ 15:00/);
    expect((await calls()).map(item => item.id)).toEqual([call.id]);
    // Nobody presses End. The booked end closes the call.
    await expect(page.getByRole('link', { name: 'See what happens next and your data choices', exact: true })).toBeVisible({ timeout: 150_000 });
    expect(Date.now()).toBeGreaterThanOrEqual(began.getTime() + 899_000); expect(Date.now()).toBeLessThan(began.getTime() + 940_000);

    // Not ready, then missed. This candidate is set up through the API; the screens are the subject.
    const second = await invite('Arjun'), token = new URL(second.link).pathname.split('/').at(-1)!, other = await candidate.newPage();
    const { starts } = (await (await candidate.request.get(`${api}/candidate/slots?token=${token}`)).json()).data;
    expect((await candidate.request.post(`${api}/candidate/booking`, { headers: keyed(), data: { token, start: starts[4], timeZone: 'Asia/Kolkata' } })).status()).toBe(201);
    const opened = (await (await candidate.request.post(`${api}/candidate/consent`, { headers, data: { action: 'open', token } })).json()).data;
    expect((await candidate.request.post(`${api}/candidate/consent`, { headers, data: { action: 'accept', token, sessionId: opened.sessionId, version: opened.disclosure.version, recording: true, processing: true } })).ok()).toBe(true);
    expect((await candidate.request.post(`${api}/candidate/resume?token=${token}`, { headers: { ...headers, 'Content-Type': 'application/pdf' }, data: resumePdf() })).ok()).toBe(true);
    // The time has come and the plan is still being built: Start stays locked, and the page changes by itself.
    await move(-2, opened.sessionId); await other.goto(second.link);
    await expect(heading(other, 'We are still preparing your interview')).toBeVisible();
    await expect(other.getByRole('button', { name: 'Start interview', exact: true })).toBeDisabled();
    await accessible(other, 'wait-preparing');
    // The planner answers with something unusable until the queue gives up. Only the waits between tries are skipped.
    planner.answer = 'unusable';
    try {
      for (let tries = 1; tries <= 5; tries++) {
        await failingJobs();
        await environment.database.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE "idempotencyKey"=$1 AND "jobStatus"='pending'`, [`build_plan:${opened.sessionId}`]);
      }
    } finally { planner.answer = 'plan'; }
    await expect(heading(other, "We couldn't get the interview ready")).toBeVisible();
    await expect(other.getByRole('link', { name: 'Email the recruiter', exact: true })).toHaveAttribute('href', /^mailto:hiring@example\.test/);
    await accessible(other, 'wait-not-ready');
    await move(-16, opened.sessionId); await other.goto(second.link + '/room');
    await expect(other).toHaveURL(second.link + '/wait');
    await expect(heading(other, 'This interview time has passed')).toBeVisible();
    await accessible(other, 'wait-missed');
    await press(other.getByRole('link', { name: 'See your data options', exact: true }));
    await expect(heading(other, 'Your data options')).toBeVisible();
    await expect(other.getByText('We keep your consent and resume', { exact: false })).toBeVisible();
    await accessible(other, 'missed-data-options');
  } finally { await closeAll(interviewer, candidate, owner); }
});
