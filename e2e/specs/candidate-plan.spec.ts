import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/email';
import { resumePdf } from '../fixtures/resume-data';
import { planner } from '../fixtures/planner';
import { interviewPlan, rubric } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract (Scheduling, Done when 1 and 6): from the candidate list the owner opens a booked candidate's
// plan by keyboard. It waits for the resume, shows it is building, changes to the finished plan by itself,
// survives a reload and a later change of the role's rubric, and offers nothing to edit. A plan that could not be built and an old link are explained.
// Regression: the page needs a reload to show a finished plan; a failed plan looks unfinished; an edit
// control appears; a screen reader is not told that the plan is ready; long questions overflow a phone.
// New; closest plan-approval.spec.ts owns the role's rubric. tests/plans/candidate-plan-access.test.ts owns
// who may read and that nothing changes it. Real app, storage and jobs; planner and mail are stand-ins.
test('Read the interview plan of a booked candidate as it is built', async ({ browser, app, ownerState, mail, sendEmails, environment }, testInfo) => {
  const owner = await browser.newContext({ storageState: ownerState, viewport: { width: 1440, height: 900 } }), candidate = await browser.newContext();
  try {
    const headers = { Origin: app.baseURL }, keyed = () => ({ ...headers, 'Idempotency-Key': crypto.randomUUID() }), api = app.baseURL + '/api/v1';
    const role = (await (await owner.request.post(`${api}/roles`, { headers, data: { title: 'Backend Engineer', seniority: 'SDE 2', durationSeconds: 900, jobDescription: 'Build reliable services.' } })).json()).data.id;
    for (const [suffix, data] of [['/plans', {}], ['/plans/approve', { action: 'approve', version: 1 }]] as const)
      expect((await owner.request.post(`${api}/roles/${role}${suffix}`, { headers: keyed(), data })).ok()).toBe(true);
    // Emailed, booked and agreed. The returned function uploads the resume.
    const book = async (name: string) => {
      const email = `${name.toLowerCase()}-${crypto.randomUUID()}@example.com`;
      const added = await owner.request.post(`${api}/roles/${role}/candidates`, { headers: keyed(), data: { name: `${name} Pillai`, email } });
      expect(added.status()).toBe(201); await sendEmails();
      const token = new URL(mail.link(email) as string).pathname.split('/').at(-1)!;
      const { starts } = (await (await candidate.request.get(`${api}/candidate/slots?token=${token}`)).json()).data;
      expect((await candidate.request.post(`${api}/candidate/booking`, { headers: keyed(), data: { token, start: starts[2], timeZone: 'Asia/Kolkata' } })).status()).toBe(201);
      const { sessionId, disclosure } = (await (await candidate.request.post(`${api}/candidate/consent`, { headers, data: { action: 'open', token } })).json()).data;
      expect((await candidate.request.post(`${api}/candidate/consent`, { headers, data: { action: 'accept', token, sessionId, version: disclosure.version, recording: true, processing: true } })).ok()).toBe(true);
      const upload = async () => expect((await candidate.request.post(`${api}/candidate/resume?token=${token}`, { headers: { ...headers, 'Content-Type': 'application/pdf' }, data: resumePdf() })).ok()).toBe(true);
      return { candidateId: (await added.json()).data.candidateId as string, sessionId: sessionId as string, upload };
    };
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

    const meera = await book('Meera'), page = await owner.newPage(), list = `${app.baseURL}/roles/${role}/candidates`;
    await page.goto(list);
    // Tab reaches the link; the test does not put the focus there itself.
    const link = page.getByRole('link', { name: 'View plan for Meera Pillai', exact: true });
    await expect(link).toBeVisible();
    for (let step = 0; step < 40 && !(await link.evaluate(item => item === document.activeElement)); step++) await page.keyboard.press('Tab');
    await expect(link).toBeFocused(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${list}/${meera.candidateId}/plan`);
    await expect(page.getByRole('heading', { name: 'Interview plan for Meera Pillai', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Waiting for the resume', exact: true })).toBeVisible();
    await accessible(page, 'plan-waiting');
    await meera.upload(); await page.reload();
    await expect(page.getByText('this page updates by itself', { exact: false })).toBeVisible();
    // The same status line stays on the page and changes its words: that is what a screen reader reads out.
    const status = page.locator('.recruiter-content').getByRole('status');
    await expect(status).toHaveText('The plan is being built.');
    await status.evaluate(item => { item.id = 'same-line'; });
    await accessible(page, 'plan-building');

    // The job runner builds the plan. Nobody touches the page.
    expect(await sendEmails()).toContain('build_plan');
    const topics = page.getByRole('region', { name: 'Topics, in order', exact: true });
    await expect(topics).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#same-line')).toHaveText('The plan is ready.');
    // Then the role's rubric is changed and approved again. This candidate's plan stays as it was built.
    for (const later of [false, true]) {
      if (later) {
        const plans = `${api}/roles/${role}/plans`;
        expect((await owner.request.put(plans, { headers: keyed(), data: { action: 'save', version: 1, plan: { ...rubric, topicAreas: ['Kafka'] } } })).ok()).toBe(true);
        expect((await owner.request.post(`${plans}/approve`, { headers: keyed(), data: { action: 'approve', version: 2 } })).ok()).toBe(true);
        await page.reload();
      }
      await expect(page.getByText("the role's approved rubric (v1)", { exact: false })).toBeVisible();
      await expect(topics.getByRole('listitem')).toHaveCount(interviewPlan.topics.length);
      const first = topics.getByRole('listitem').first(), topic = interviewPlan.topics[0];
      for (const text of [topic.id, 'Must cover', '3 min 20 s', topic.reason, topic.openingQuestion, topic.probes[0]]) await expect(first).toContainText(text);
      await expect(page.getByRole('region', { name: 'Reserve questions', exact: true }).getByRole('row')).toHaveCount(interviewPlan.reserveBank.length + 1);
    }
    await expect(page.getByText('Introduction 2 min + topics 6 min 40 s + spare 4 min 20 s + closing 2 min = 15 min', { exact: true })).toBeVisible();
    // The bar has every part of that line: introduction, each topic, spare time and closing, up to the full length.
    const bar = page.getByRole('img', { name: /^Introduction 2 min/ }).locator('span');
    await expect(bar).toHaveCount(interviewPlan.topics.length + 3);
    expect(await bar.evaluateAll(items => Math.round(items.reduce((sum, item) => sum + parseFloat((item as HTMLElement).style.width), 0)))).toBe(100);
    await expect(topics.getByText('Must cover', { exact: true }).first().locator('svg')).toHaveCount(1);
    // Nothing on the page changes the plan.
    await expect(page.locator('.recruiter-content').locator('button, input, textarea, select, form')).toHaveCount(0);
    await accessible(page, 'plan-ready');
    await checkScreen(page, { name: 'Interview plan', path: `${list}/${meera.candidateId}/plan` });

    // The planner answers with something unusable until the queue gives up. Only the waits between tries are skipped.
    const arjun = await book('Arjun'); await arjun.upload();
    planner.answer = 'unusable';
    try {
      for (let tries = 1; tries <= 5; tries++) {
        expect(await sendEmails(true)).toContain('build_plan');
        await environment.database.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE "idempotencyKey"=$1 AND "jobStatus"='pending'`, [`build_plan:${arjun.sessionId}`]);
      }
    } finally { planner.answer = 'plan'; }
    await page.goto(`${list}/${arjun.candidateId}/plan`);
    await expect(page.getByRole('heading', { name: "We couldn't build this plan", exact: true })).toBeVisible();
    await expect(page.locator('.recruiter-content').getByRole('alert')).toContainText('once more 5 minutes before the interview');
    await accessible(page, 'plan-failed');

    await page.goto(`${list}/${crypto.randomUUID()}/plan`);
    await expect(page.getByRole('heading', { name: 'Candidate not found', exact: true })).toBeVisible();
    await accessible(page, 'plan-not-found');
    await page.getByRole('link', { name: 'Back to candidates', exact: true }).press('Enter');
    await expect(page).toHaveURL(list);
  } finally { await candidate.close(); await owner.close(); }
});
