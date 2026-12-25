import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/email';
import { resumePdf } from '../fixtures/resume-data';
import { interviewPlan } from '../../tests/plans/fixture';
import { checkScreen } from '../../.forge/design/render-check.mjs';

// Contract (Scheduling, Done when 1 and 6): from the candidate list the owner opens a booked candidate's
// plan by keyboard. It waits for the resume, shows it is building, changes to the finished plan by itself,
// survives a reload and offers nothing to edit. A plan that could not be built and an old link are explained.
// Regression: the page needs a reload to show a finished plan; a failed plan looks unfinished; an edit
// control appears; long questions overflow a phone.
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
    await page.getByRole('link', { name: 'View plan for Meera Pillai', exact: true }).press('Enter');
    await expect(page).toHaveURL(`${list}/${meera.candidateId}/plan`);
    await expect(page.getByRole('heading', { name: 'Interview plan for Meera Pillai', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Waiting for the resume', exact: true })).toBeVisible();
    await accessible(page, 'plan-waiting');
    await meera.upload(); await page.reload();
    await expect(page.getByText('this page updates by itself', { exact: false })).toBeVisible();
    await accessible(page, 'plan-building');

    // The job runner builds the plan. Nobody touches the page.
    expect(await sendEmails()).toContain('build_plan');
    const topics = page.getByRole('region', { name: 'Topics, in order', exact: true });
    await expect(topics).toBeVisible({ timeout: 15_000 });
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(topics.getByRole('listitem')).toHaveCount(interviewPlan.topics.length);
      const first = topics.getByRole('listitem').first(), topic = interviewPlan.topics[0];
      for (const text of [topic.id, 'Must cover', '3 min 20 s', topic.reason, topic.openingQuestion, topic.probes[0]]) await expect(first).toContainText(text);
      await expect(page.getByRole('region', { name: 'Reserve questions', exact: true }).getByRole('row')).toHaveCount(interviewPlan.reserveBank.length + 1);
    }
    await expect(page.getByText('Introduction 2 min + topics 6 min 40 s + closing 2 min + spare 4 min 20 s = 15 min', { exact: true })).toBeVisible();
    // Nothing on the page changes the plan.
    await expect(page.locator('.recruiter-content').locator('button, input, textarea, select, form')).toHaveCount(0);
    await accessible(page, 'plan-ready');
    await checkScreen(page, { name: 'Interview plan', path: `${list}/${meera.candidateId}/plan` });

    // The planner used every try. Only the queue's last mark is written here; the tries themselves are in the server test.
    const arjun = await book('Arjun'); await arjun.upload();
    await environment.database.query(`UPDATE jobs."Job" SET "jobStatus"='failed', attempts=5, "lastError"='attempt_limit' WHERE "idempotencyKey"=$1`, [`build_plan:${arjun.sessionId}`]);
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
