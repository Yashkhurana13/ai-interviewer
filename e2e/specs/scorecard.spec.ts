import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/room';
import { admittedCandidate } from '../fixtures/admitted';
import { scorer } from '../fixtures/planner';
import { interviewPlan, rubric } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract: the owner opens a saved result from the candidate list and reads the end status, scores,
// quotes with their times, the question asked and the recommendation; a partial result shows Not
// reached and no recommendation; waiting, pending, failed and no-transcript each say what they are;
// an earlier attempt stays reachable.
// Regression: a pending or failed scoring shown as a finished scorecard, a partial interview given a
// recommendation, a quote without its time, an earlier attempt lost after New link.
// New; closest invitations.spec.ts owns the list, not results. tests/scoring/access.test.ts owns who
// may read. Every result here is pushed and scored through the app; the scoring model is the only fake.
const at = (second: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, second)).toISOString();
const [reached, later] = interviewPlan.topics.map(topic => topic.id);
const say = (seq: number, speaker: 'ai' | 'candidate', text: string, kind: string, topicId = reached) =>
  ({ seq, speaker, text, startAt: at(seq * 61), endAt: at(seq * 61 + 30), interrupted: false, topicId, kind });
const transcript = [say(1, 'ai', 'Explain a project decision.', 'question'),
  say(2, 'candidate', 'I moved the payments service to idempotent retries and measured duplicates.', 'answer'),
  say(3, 'ai', 'What did you measure?', 'cross'),
  say(4, 'candidate', 'Duplicates fell from two percent to zero.', 'answer'),
  say(5, 'ai', 'How do you explain a trade-off?', 'question', later),
  say(6, 'candidate', 'I write the options down with one line on cost for each.', 'answer', later)];
const summary = { covered: [], claims: [], weakAnswers: [], openThreads: [] };
const answer = (scores: (number | null)[], quote = 'idempotent retries') => ({ summary: 'Clear on retries and on what was measured.',
  competencies: rubric.competencies.map((item, index) => ({ name: item.name, score: scores[index], reason: scores[index] === null ? 'Not reached.' : 'Gave a concrete example.',
    evidence: scores[index] === null ? [] : index === 0 ? [{ seq: 2, quote }, { seq: 4, quote: 'Duplicates fell from two percent to zero.' }] : [{ seq: 4, quote: 'Duplicates fell' }] })) });

test('Build now scorecard shows saved evidence, a partial result and each unfinished state, by keyboard in both themes', async ({ browser, app, ownerState, livekit, buildPlans, failingJobs }) => {
  test.slow();
  const owner = await browser.newContext({ storageState: ownerState, viewport: { width: 1440, height: 900 } });
  const page = await owner.newPage();
  const candidates: import('@playwright/test').BrowserContext[] = [];
  try {
    let who: Awaited<ReturnType<typeof admittedCandidate>> | undefined;
    // One more attempt by the same person: admitted, planned and joined. `end` is the interviewer's report.
    const attempt = async () => {
      const candidate = await browser.newContext(); candidates.push(candidate);
      who = await admittedCandidate(owner, candidate, app.baseURL, who && { role: who.role, candidateId: who.candidateId });
      await buildPlans();
      const { sessionId, room, token } = who;
      expect((await candidate.request.post(app.baseURL + '/api/v1/candidate/session', { headers: { Origin: app.baseURL }, data: { token, action: 'join' } })).status()).toBe(200);
      return async (change: Record<string, unknown>) => {
        const [sent] = (await livekit.dispatches.listDispatch(room)).filter(item => item.agentName === 'interviewer');
        const body = { ...JSON.parse(readFileSync('contracts/fixtures/end-push.json', 'utf8')), sessionId, startedAt: at(0), endedAt: at(900), transcript,
          topics: interviewPlan.topics.map(topic => ({ id: topic.id, status: 'done', crossUsed: 0, summary })), ...change };
        const pushed = await fetch(`${app.baseURL}/api/internal/interviews/${sessionId}/end`, { method: 'POST',
          headers: { Authorization: `Bearer ${JSON.parse(sent.metadata).agentToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        expect(pushed.status, await pushed.clone().text()).toBe(200);
      };
    };
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });

    // Attempt 1 completes. Until the scoring job has run the page says so and shows no score.
    let end = await attempt();
    const list = `${app.baseURL}/roles/${who!.role}/candidates`, card = `${list}/${who!.candidateId}/scorecard`;
    await page.goto(card);
    await expect(heading('The interview is in progress')).toBeVisible();
    await expect(page.getByText('Interview status: In progress', { exact: true })).toBeVisible();
    await end({});
    await page.reload();
    await expect(heading('Scoring is not finished')).toBeVisible();
    await expect(page.getByText('Interview status: Completed', { exact: true })).toBeVisible();
    await expect(page.getByText('Recommendation')).toHaveCount(0);
    await expect(page.getByText('/ 5')).toHaveCount(0);
    scorer.answer = answer([5, 4, 4]);
    await buildPlans();

    // The owner reaches the scorecard from the candidate list by keyboard. The list shows the end status and scores.
    await page.goto(list);
    const row = page.getByRole('row').filter({ hasText: 'Meera Pillai' });
    const open = row.getByRole('link', { name: 'Completed: scorecard for Meera Pillai', exact: true });
    const cells = async () => (await row.getByRole('cell').allInnerTexts()).slice(-5, -1).map(text => text.trim());
    await expect.poll(cells).toEqual(['5.0', '4.0', '4.0', 'Strong yes']);
    await checkScreen(page, { name: 'Role candidate list with scores', path: list });
    await open.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(card);
    await expect(heading('Meera Pillai')).toBeVisible();
    await expect(page.getByText('Interview status: Completed', { exact: true })).toBeVisible();
    const result = page.getByRole('region', { name: 'Result' });
    await expect(result).toContainText('Strong yes');
    await expect(result).toContainText('weighted score of 4.0 or more and no competency below 3');
    for (const [area, score] of [['Technical', '5.0'], ['Projects', '4.0'], ['Communication', '4.0']]) {
      await expect(result.getByRole('group', { name: `${area} score`, exact: true })).toContainText(`${score} / 5`);
    }
    // 60*5 + 25*4 + 15*4 = 460 / 100
    await expect(page.getByText('Weighted score 4.60')).toBeVisible();
    await expect(page.getByText('Clear on retries and on what was measured.')).toBeVisible();
    const first = page.getByRole('listitem').filter({ has: heading(rubric.competencies[0].name) });
    await expect(first).toContainText('Weight 60%'); await expect(first).toContainText('Score 5 / 5');
    await expect(first).toContainText(`5: ${rubric.competencies[0].anchors['5']}`);
    // The question asked, and each quote word for word with its moment in the call.
    // Each quote sits under the question it answers.
    await expect(first.locator('p, figure').filter({ hasText: /^(Asked at|Said at)/ })).toHaveText(['Asked at 01:01 · Explain a project decision.',
      'Said at 02:02“idempotent retries”', 'Asked at 03:03 · What did you measure?', 'Said at 04:04“Duplicates fell from two percent to zero.”']);
    await expect(first.getByRole('figure')).toHaveText(['Said at 02:02“idempotent retries”', 'Said at 04:04“Duplicates fell from two percent to zero.”']);
    await expect(page.getByText('Not scored: accent, speaking pace, camera and integrity signals never change a score.')).toBeVisible();
    await expect(page.getByText(/Profile dev · scoring model gemini-3\.1-flash-lite · prompt [0-9a-f]{8} · plan and rubric v1 · scored/)).toBeVisible();
    await expect(page.getByText('plan v1', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Not reached')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Interview attempts' })).toHaveCount(0);

    // Both themes: no serious accessibility problem, no sideways scroll at phone width, score on one line.
    await checkScreen(page, { name: 'Scorecard', path: card });
    for (const theme of ['light', 'dark'] as const) {
      await page.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /light/);
      await expect.poll(() => page.evaluate(() => document.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
      expect((await new AxeBuilder({ page }).analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
      for (const width of [375, 390, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const score = await first.getByText('5 / 5').boundingBox();
        expect(score!.height).toBeLessThan(30);
      }
    }

    // Attempt 2 drops after the first topic. While it is in progress, the list still leads to the earlier result.
    end = await attempt();
    await page.goto(list);
    await expect(row).toContainText('In progress');
    await expect.poll(cells).toEqual(['—', '—', '—', '—']);
    const earlier = row.getByRole('link', { name: 'Earlier scorecard for Meera Pillai', exact: true });
    await earlier.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(card + '?attempt=1');
    await expect(page.getByRole('region', { name: 'Result' })).toContainText('Strong yes');
    // The plan's first topic tests the technical and communication competencies, so those are scored;
    // the project competency belongs to the topic that was never asked.
    await end({ endStatus: 'Dropped', endedReason: 'candidate_dropped', endedAt: at(380),
      topics: interviewPlan.topics.map(topic => ({ id: topic.id, status: topic.id === reached ? 'done' : 'skipped', crossUsed: 0, summary })) });
    scorer.answer = answer([5, null, 4]);
    await buildPlans();
    await page.goto(card);
    await expect(page.getByText('Interview status: Dropped', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Partial scorecard' })).toContainText('Partial scorecard: the interview ended early, at 06:20');
    await expect(result).toContainText('No recommendation'); await expect(result).toContainText('Only completed interviews get a recommendation');
    await expect(result).not.toContainText('Strong yes');
    await expect(result.getByRole('group', { name: 'Projects score', exact: true })).toContainText('Projects— / 5Not reached');
    await expect(result.getByRole('group', { name: 'Technical score', exact: true })).toContainText('TechnicalPartial5.0 / 5');
    // (60*5 + 15*4) / 75
    await expect(page.getByText('Weighted score 4.80, partial')).toBeVisible();
    const unreached = page.getByRole('listitem').filter({ has: heading(rubric.competencies[1].name) });
    await expect(unreached).toContainText('Not reached'); await expect(unreached.getByRole('figure')).toHaveCount(0);
    await expect(page.getByText('one line on cost')).toHaveCount(0);
    await checkScreen(page, { name: 'Partial scorecard', path: card });

    // The earlier attempt stays reachable by keyboard, with its own result.
    const attempts = page.getByRole('navigation', { name: 'Interview attempts' });
    await expect(attempts).toContainText('Attempt 2 of 2');
    await attempts.getByRole('link', { name: 'See attempt 1', exact: true }).focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(card + '?attempt=1');
    await expect(page.getByText('Interview status: Completed', { exact: true })).toBeVisible();
    await expect(result).toContainText('Strong yes');
    await expect(page.getByRole('navigation', { name: 'Interview attempts' })).toContainText('Attempt 1 of 2');
    await page.goto(list);
    await expect(row).toContainText('Attempt 2 of 2');
    await expect.poll(cells).toEqual(['5.0', '—', '4.0', 'No recommendation']);
    await expect(row.getByRole('link', { name: 'Earlier scorecard for Meera Pillai', exact: true })).toHaveCount(0);
    await expect(row.getByRole('link', { name: 'Dropped: scorecard for Meera Pillai', exact: true })).toBeVisible();

    // Attempt 3: the scoring model invents a quote, twice. No score is shown.
    end = await attempt();
    await end({});
    scorer.answer = answer([5, 5, 5], 'I rewrote the whole platform');
    await buildPlans();
    await page.goto(card);
    await expect(heading('Scoring failed')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'did not pass the checks' })).toBeVisible();
    await expect(page.getByText('I rewrote the whole platform')).toHaveCount(0);
    await expect(page.getByText('/ 5')).toHaveCount(0); await expect(page.getByText('Recommendation')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Back to candidates', exact: true })).toHaveAttribute('href', new URL(list).pathname);

    await page.goto(list); await expect.poll(cells).toEqual(['—', '—', '—', 'Scoring failed']);

    // The scoring service refuses every call. The job runner tries the job, reports each failure and
    // tries again when it is next due, until the queue gives up. Then the page says scoring could not
    // run, not that an answer failed its checks, and shows no score.
    end = await attempt();
    await end({});
    scorer.answer = 'unavailable';
    await page.goto(card);
    await expect(heading('Scoring is not finished')).toBeVisible();
    await page.goto(list); await expect(row.getByRole('link', { name: 'Completed: scorecard for Meera Pillai', exact: true })).toBeVisible();
    await expect.poll(cells).toEqual(['—', '—', '—', '—']); await page.goto(card);
    await expect(async () => { await failingJobs(); await page.reload(); await expect(heading('Scoring could not run')).toBeVisible({ timeout: 1000 }); })
      .toPass({ timeout: 150_000, intervals: [2000] });
    await expect(heading('Scoring could not run')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'The scoring service did not answer after several tries' })).toBeVisible();
    await expect(page.getByText('did not pass the checks')).toHaveCount(0);
    await expect(heading('Scoring is not finished')).toHaveCount(0);
    await expect(page.getByText('/ 5')).toHaveCount(0); await expect(page.getByText('Recommendation')).toHaveCount(0);

    await page.goto(list); await expect.poll(cells).toEqual(['—', '—', '—', 'Scoring could not run']);

    // Attempt 5: the call ended before the candidate said anything. No transcript, nothing scored.
    end = await attempt();
    await end({ endStatus: 'Dropped', endedReason: 'candidate_dropped', transcript: transcript.slice(0, 1) });
    await buildPlans();
    await page.goto(card);
    await expect(heading('No transcript')).toBeVisible();
    await expect(page.getByText('Interview status: Dropped', { exact: true })).toBeVisible();
    await expect(page.getByText('/ 5')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Interview attempts' })).toContainText('Attempt 5 of 5');

    // fix/completed-skipped-topic: a completed call can run out of time before a topic.
    // The page must distinguish coverage from end status and explain why there is no recommendation.
    end = await attempt();
    await end({ transcript: transcript.slice(0, 4), topics: interviewPlan.topics.map(topic => ({ id: topic.id,
      status: topic.id === reached ? 'done' : 'skipped', crossUsed: 0, summary })) });
    scorer.answer = answer([5, null, 4]);
    await buildPlans();
    await page.goto(card);
    await expect(page.getByText('Interview status: Completed', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Partial scorecard' })).toContainText('Some competencies were not reached because time ran out.');
    await expect(page.getByRole('region', { name: 'Partial scorecard' })).not.toContainText('ended early');
    await expect(result).toContainText('No recommendation');
    await expect(result).toContainText('A recommendation needs a completed interview and a score for every competency.');
    await expect(result).not.toContainText('Only completed interviews');
    await expect(unreached).toContainText('Not reached');
    await expect(unreached.getByRole('figure')).toHaveCount(0);
    await expect(page.getByText('Weighted score 4.80, partial')).toBeVisible();
    await page.getByLabel('Theme', { exact: true }).selectOption('system');
    await checkScreen(page, { name: 'Completed scorecard with unreached competencies', path: card });

    // A scorecard that does not exist, and a signed-out visit.
    await page.goto(`${list}/${crypto.randomUUID()}/scorecard`);
    await expect(heading('Scorecard unavailable')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Roles', exact: true })).toBeVisible();
    const stranger = await browser.newContext(); candidates.push(stranger);
    const outside = await stranger.newPage();
    await outside.goto(card);
    await expect(outside).toHaveURL(/\/sign-in/);
  } finally { scorer.answer = null; await owner.close(); for (const context of candidates) await context.close(); }
});
