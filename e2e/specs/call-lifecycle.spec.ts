import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { test, expect } from '../fixtures/room';
import { admittedCandidate } from '../fixtures/admitted';
import { standInInterviewer } from '../fixtures/interviewer';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: the interviewer's words show as captions; when the interviewer reports the end, the candidate's room closes and the closing screen
// says what happens next, shows the retention date, and saves an optional rating and a deletion request.
// Regression: a candidate left in a dead room, no pass refused after the end, a rating or deletion
// request lost on reload, a deletion asked for by one stray click, or the screen shown to another browser.
// New; closest room-entry.spec.ts ends at the candidate's own Stop. lifecycle.test.ts owns the end statuses.
// LiveKit is real. Hardware is the only fake; the test acts as the interviewer for the one end push.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

test('Build now closing screen follows the interviewer ending the call and saves the candidate\'s answers', async ({ browser, app, ownerState, livekit, buildPlans }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const stranger = await browser.newContext();
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    const { url, sessionId, room } = await admittedCandidate(owner, candidate, app.baseURL);
    await buildPlans();
    const page = await candidate.newPage(), done = new URL(url).pathname + '/done';
    await page.goto(url + '/room');
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    // Before the end there is no closing screen to fill in.
    await page.goto(url + '/done');
    await expect(page.getByRole('heading', { name: 'Your interview has not ended', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Go back to the interview', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();

    // The interviewer's spoken words appear as captions, and each new line replaces the last.
    interviewer = await standInInterviewer(browser, app.baseURL, livekit, room);
    await expect(page.getByRole('status').filter({ hasText: 'Listening' })).toBeVisible();
    await expect(page.getByText('The question appears here when the interviewer speaks.')).toBeVisible();
    await interviewer.say('Hello Meera, describe your project.');
    await expect(page.getByText('Hello Meera, describe your project.', { exact: true })).toBeVisible();
    await interviewer.say('Welcome back. Describe your project.');
    await expect(page.getByText('Welcome back. Describe your project.', { exact: true })).toBeVisible();
    await expect(page.getByText('Hello Meera, describe your project.', { exact: true })).toHaveCount(0);

    // The interviewer reports the end.
    const [sent] = (await livekit.dispatches.listDispatch(room)).filter(item => item.agentName === 'interviewer');
    const startedAt = new Date(Date.now() - 891_000).toISOString(), endedAt = new Date().toISOString();
    const body = { ...JSON.parse(readFileSync('contracts/fixtures/end-push.json', 'utf8')), sessionId, startedAt, endedAt, transcript: [] };
    const pushed = await fetch(`${app.baseURL}/api/internal/interviews/${sessionId}/end`, { method: 'POST',
      headers: { Authorization: `Bearer ${JSON.parse(sent.metadata).agentToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(pushed.status, await pushed.clone().text()).toBe(200);
    await expect(page.getByRole('heading', { name: 'This interview has ended', exact: true })).toBeVisible();
    expect(await livekit.rooms.listRooms([room])).toEqual([]);
    await page.getByRole('link', { name: 'See what happens next and your data choices', exact: true }).click();
    await expect(page).toHaveURL(url + '/done');

    await expect(page.getByRole('heading', { name: 'Thank you, Meera', exact: true })).toBeVisible();
    const until = new Date(Date.parse(endedAt) + 90 * 86_400_000).toISOString().slice(0, 10);
    // The length is the time since this candidate joined, a few seconds here.
    await expect(page.getByText(/^Your interview is complete\. It took 00:\d\d\. You can close this tab\.$/)).toBeVisible();
    await expect(page.getByText('A person at Screenly reviews your interview and makes the decision.')).toBeVisible();
    await expect(page.getByText(`for 90 days, until ${until}, then delete them`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'owner@example.test' })).toHaveAttribute('href', /^mailto:owner@example\.test/);

    // The rating is optional: sending nothing asks for a number, and a choice is saved.
    const send = page.getByRole('button', { name: 'Send feedback', exact: true });
    const scale = page.getByRole('group', { name: /How natural did the conversation feel\?.*never affects your score/ });
    await expect(scale.getByRole('radio')).toHaveCount(5);
    await send.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Choose a number from 1 to 5 first.' })).toBeVisible();
    await scale.getByRole('radio', { name: '1 Not at all', exact: true }).focus();
    for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
    await expect(scale.getByRole('radio', { name: '4', exact: true })).toBeChecked();
    await candidate.setOffline(true);
    await send.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Check your connection and try again.' })).toBeVisible();
    await candidate.setOffline(false);
    await send.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Your feedback is saved.' })).toBeVisible();

    // Deletion is asked for twice over, and can be backed out of.
    const ask = page.getByRole('button', { name: 'Request deletion of my data', exact: true });
    await ask.press('Enter');
    await expect(page.getByText('This cannot be undone, and your interview cannot be reviewed afterwards.')).toBeVisible();
    await page.getByRole('button', { name: 'Keep my data', exact: true }).press('Enter');
    await expect(ask).toBeVisible();

    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact ?? ''))).toEqual([]);
      const image = testInfo.outputPath(`closing-${theme}.png`);
      await page.screenshot({ path: image, fullPage: true });
      await testInfo.attach(`closing-${theme}`, { path: image, contentType: 'image/png' });
    }
    await checkScreen(page, { name: 'Candidate closing', path: url + '/done' });

    await ask.press('Enter');
    await page.getByRole('button', { name: 'Yes, request deletion', exact: true }).press('Enter');
    const received = page.getByRole('status').filter({ hasText: 'We have your deletion request.' });
    await expect(received).toBeVisible();
    // Both answers are still there after a reload.
    await page.reload();
    await expect(received).toBeVisible();
    await expect(ask).toHaveCount(0);
    await expect(scale.getByRole('radio', { name: '4', exact: true })).toBeChecked();
    await expect(page.getByRole('status').filter({ hasText: 'Your feedback is saved.' })).toBeVisible();

    // The room cannot be entered again, and another browser sees nothing of this interview.
    await page.goto(url + '/room');
    await expect(page.getByRole('heading', { name: 'This interview has ended', exact: true })).toBeVisible();
    const other = await stranger.newPage();
    await other.goto(app.baseURL + done);
    await expect(other.getByRole('heading', { name: 'This page is unavailable', exact: true })).toBeVisible();
    await expect(other.getByText('Meera')).toHaveCount(0);
  } finally { await interviewer?.close(); await stranger.close(); await candidate.close(); await owner.close(); }
});
