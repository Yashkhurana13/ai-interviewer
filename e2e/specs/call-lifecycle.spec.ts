import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { test, expect } from '../fixtures/room';
import { admittedCandidate, closeAll, withoutHotReload } from '../fixtures/admitted';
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
  // The first browser test of a run pays for the dev server's first compile of every page it visits.
  test.slow();
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const stranger = await browser.newContext();
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    await withoutHotReload(candidate);
    const { url, sessionId, room } = await admittedCandidate(owner, candidate, app.baseURL);
    await buildPlans();
    const page = await candidate.newPage(), done = new URL(url).pathname + '/done';
    await page.goto(url + '/room');
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    // Before the end there is no closing screen to fill in: a second tab is sent back to the interview.
    const early = await candidate.newPage();
    await early.goto(url + '/done');
    await expect(early.getByRole('heading', { name: 'Your interview has not ended', exact: true })).toBeVisible();
    await expect(early.getByRole('link', { name: 'Go back to the interview', exact: true })).toHaveAttribute('href', new URL(url).pathname + '/room');
    await expect(early.getByRole('button', { name: 'Request deletion of my data' })).toHaveCount(0);
    await early.close();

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
    // The length is the time since this candidate joined: seconds here, longer on a slow machine.
    await expect(page.getByText(/^Your interview is complete\. It took \d\d:\d\d\. You can close this tab\.$/)).toBeVisible();
    await expect(page.getByText('A person at Screenly reviews your interview and makes the decision.')).toBeVisible();
    await expect(page.getByText(`for 90 days, until ${until}, then delete them`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'owner@example.test' })).toHaveAttribute('href', /^mailto:owner@example\.test/);

    // The rating is optional: sending nothing asks for a number, and a choice is saved.
    const send = page.getByRole('button', { name: 'Send feedback', exact: true });
    const scale = page.getByRole('radiogroup', { name: /How natural did the conversation feel\?.*never affects your score/ });
    await expect(scale.getByRole('radio')).toHaveCount(5);
    // A key pressed before React has attached to a freshly loaded page is lost, so wait until it has.
    const live = (control: typeof send) => expect.poll(() => control.evaluate(node => Object.keys(node).some(key => key.startsWith('__reactProps')))).toBe(true);
    await live(send);
    await send.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Choose a number from 1 to 5 first.' })).toBeVisible();
    await scale.getByRole('radio', { name: '1 Not at all', exact: true }).focus();
    // The group chooses a number when focus reaches it while the arrow key is still down, and it
    // moves focus a moment after the key goes down. So hold each key until focus has moved, as a
    // person's finger does; a key released at once can move focus without choosing.
    for (const name of ['2', '3', '4']) {
      await page.keyboard.down('ArrowRight');
      await expect(scale.getByRole('radio', { name, exact: true })).toBeFocused();
      await page.keyboard.up('ArrowRight');
    }
    await expect(scale.getByRole('radio', { name: '4', exact: true })).toBeChecked();
    // A lost connection for this one request. Taking the whole browser offline also drops the dev
    // server's reload channel, which reloads the page a little later and loses what was chosen.
    await page.route('**/api/v1/candidate/closing', route => route.abort('internetdisconnected'));
    await send.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Check your connection and try again.' })).toBeVisible();
    await page.unroute('**/api/v1/candidate/closing');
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

    // The screen check loads the page afresh.
    // In CI the dev server has redrawn this page after the screen check, which puts the two-step
    // request back to its first step. The request itself is saved once, so the two presses are
    // repeated until the saved confirmation shows; each press has its own short limit.
    const received = page.getByRole('status').filter({ hasText: 'We have your deletion request.' });
    await expect(async () => {
      if (!await received.isVisible()) {
        await live(ask);
        await ask.press('Enter', { timeout: 3000 });
        await page.getByRole('button', { name: 'Yes, request deletion', exact: true }).press('Enter', { timeout: 3000 });
      }
      await expect(received).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 90_000 });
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
  } finally { await closeAll(interviewer, stranger, candidate, owner); }
});

// Contract: with the interviewer in the room, the candidate's mute, Repeat and A moment reach it; a
// candidate who loses the page comes back as the same participant in the same interview; and the
// candidate's own Stop leads to the closing screen.
// Regression: a control that sends nothing, a rejoin that becomes a second participant or a second
// interviewer call, or a stopped candidate with no way to the closing screen.
test('Build now live controls, a rejoin and the candidate\'s own Stop reach the closing screen', async ({ browser, app, ownerState, livekit, buildPlans }) => {
  const owner = await browser.newContext({ storageState: ownerState });
  const candidate = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    await withoutHotReload(candidate);
    const { url, candidateId, room } = await admittedCandidate(owner, candidate, app.baseURL);
    await buildPlans();
    const page = await candidate.newPage();
    await page.goto(url + '/room');
    await expect(page.getByRole('status').filter({ hasText: 'Waiting for the interviewer to join' })).toBeVisible();
    interviewer = await standInInterviewer(browser, app.baseURL, livekit, room);
    const listening = page.getByRole('status').filter({ hasText: 'Listening' });
    await expect(listening).toBeVisible();
    const candidates = async () => (await livekit.rooms.listParticipants(room)).filter(item => item.identity.startsWith('cand-'));
    const calls = async () => (await livekit.dispatches.listDispatch(room)).filter(item => item.agentName === 'interviewer').map(item => item.id);
    const before = await calls();
    expect(before).toHaveLength(1);

    await page.getByRole('button', { name: 'Repeat the question', exact: true }).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'You asked for the question again.' })).toBeVisible();
    await page.getByRole('button', { name: 'I need a moment', exact: true }).press('Enter');
    await expect.poll(interviewer.received).toEqual(['interview.control {"type":"repeat"}', 'interview.control {"type":"moment"}']);
    await page.getByRole('button', { name: 'Mute', exact: true }).press('Enter');
    await expect.poll(async () => (await candidates())[0].tracks.some(track => track.muted)).toBe(true);
    await page.getByRole('button', { name: 'Unmute', exact: true }).press('Enter');
    await expect.poll(async () => (await candidates())[0].tracks.some(track => track.muted)).toBe(false);

    // The candidate's page goes away and LiveKit sees them leave; opening the link again brings the
    // same person back into the same interview, with no second call for an interviewer.
    await page.goto('about:blank');
    await expect.poll(async () => (await candidates()).length).toBe(0);
    await page.goto(url + '/room');
    await expect(listening).toBeVisible();
    await expect.poll(async () => (await candidates()).map(item => item.identity)).toEqual([`cand-${candidateId}`]);
    expect(await calls()).toEqual(before);
    await page.getByRole('button', { name: 'Repeat the question', exact: true }).press('Enter');
    await expect.poll(async () => (await interviewer!.received()).length).toBe(3);

    await page.getByRole('button', { name: 'End interview', exact: true }).press('Enter');
    await page.getByRole('dialog', { name: 'End the interview?' }).getByRole('button', { name: 'End interview', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: 'You ended the interview', exact: true })).toBeVisible();
    await expect.poll(() => livekit.rooms.listRooms([room])).toEqual([]);
    await page.getByRole('link', { name: 'See what happens next and your data choices', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Thank you, Meera', exact: true })).toBeVisible();
    await expect(page.getByText(/^Your interview has ended\. It took \d\d:\d\d\. You can close this tab\.$/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request deletion of my data', exact: true })).toBeVisible();
  } finally { await closeAll(interviewer, candidate, owner); }
});
