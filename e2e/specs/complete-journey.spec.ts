import { readFileSync } from 'node:fs';
import { test, expect } from '../fixtures/room';
import { signInAsOwner } from '../api/owner';
import { ownerEmail } from '../fixtures/app.mjs';
import { closeAll } from '../fixtures/admitted';
import { standInInterviewer } from '../fixtures/interviewer';
import { observeMedia } from '../fixtures/media';
import { scorer } from '../fixtures/planner';
import { press } from '../fixtures/press';
import { resumePdf } from '../fixtures/resume-data';
import { startIn } from '../fixtures/start-in';
import { interviewPlan, rubric } from '../../tests/plans/fixture';

// Contract (Done when 1, 2 and 6): decision 0010 steps 1 to 8 on the screens alone, in one sitting, from an
// emailed booking link: role, plan, candidate, booking, consent, resume, devices, call with a repeat and a
// drop, closing screen, transcript and scorecard. A wrong owner password and an expired link are refused.
// Regression: two parts that each work do not meet: an approved plan that cannot be invited to, a booked
// session the room does not know, a rejoin that starts again, a result the owner's list does not lead to.
// New; closest scheduled-interview.spec.ts stops at the end of the call and sets the role up through the API.
// Themes, axe and small screens stay with each screen's own spec. Real app, Postgres, storage, jobs and
// LiveKit. Stand-ins only for the outside services (planner, scorer, mail), the hardware and the voice.
test.use({ timezoneId: 'Asia/Kolkata', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

test('The complete interview: from a new role to a scorecard', async ({ browser, app, mail, livekit, buildPlans, environment }, testInfo) => {
  test.setTimeout(300_000);
  const owner = await browser.newContext({ viewport: { width: 1440, height: 900 } }), candidate = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Kolkata' });
  let interviewer: Awaited<ReturnType<typeof standInInterviewer>> | undefined;
  try {
    await observeMedia(candidate);
    const desk = await owner.newPage(), page = await candidate.newPage();
    // The dev server builds a page the first time it is opened, so loading one may take longer than a step on it.
    for (const each of [desk, page]) { each.setDefaultTimeout(20_000); each.setDefaultNavigationTimeout(60_000); }
    const button = (name: string | RegExp, on = page) => on.getByRole('button', { name, exact: true }), link = (name: string | RegExp, on = page) => on.getByRole('link', { name, exact: true });
    const heading = (name: string | RegExp, on = page) => on.getByRole('heading', { name, exact: true });
    const keep = async (name: string, on = page) => { const path = testInfo.outputPath(`${name}.png`); await on.screenshot({ path, fullPage: true }); await testInfo.attach(name, { path, contentType: 'image/png' }); };

    // 1. The owner signs in; a wrong password does not. They write a role.
    await desk.goto(`${app.baseURL}/roles`);
    await expect(button('Sign in', desk)).toBeEnabled();
    await signInAsOwner(desk, ownerEmail, 'wrong-password');
    await expect(desk.getByRole('alert').filter({ hasText: 'Email or password is incorrect' })).toBeVisible();
    await expect(desk).toHaveURL(/\/sign-in$/);
    await signInAsOwner(desk);
    await press(link('New role', desk).first());
    await expect(button('Create role', desk)).toBeEnabled();
    await desk.getByLabel('Title', { exact: true }).fill('Backend Engineer (Go)');
    await desk.getByLabel('15 minutes · demo mode').check();
    await desk.getByLabel('Job description', { exact: true }).fill('Build and maintain reliable Go services.');
    await press(button('Create role', desk));

    // 2. They read the draft plan, change two weights and approve it.
    await press(link('Interview plan for Backend Engineer (Go)', desk));
    await press(button('Generate draft', desk));
    await expect(desk.getByText('Draft · v1', { exact: true })).toBeVisible();
    const [first, second] = rubric.competencies;
    await desk.getByLabel(`${first.name} weight (%)`).fill(String(first.weight - 5));
    await desk.locator('summary').filter({ hasText: second.name }).press('Enter');
    await desk.getByLabel(`${second.name} weight (%)`).fill(String(second.weight + 5));
    await press(button('Save draft', desk));
    await expect(desk.getByText('Draft · v2', { exact: true })).toBeVisible();
    await press(button('Approve plan', desk));
    await press(desk.getByRole('dialog', { name: 'Approve this plan?' }).getByRole('button', { name: 'Approve version 2' }));
    await expect(desk.getByText('Approved · v2', { exact: true })).toBeVisible();
    await keep('1-plan-approved', desk);

    // 3. They add the volunteer, who gets the email. A second candidate's link runs out.
    const role = new URL(desk.url()).pathname.split('/')[2], list = `${app.baseURL}/roles/${role}/candidates`;
    await desk.goto(list);
    const add = async (name: string, email: string) => {
      await expect(button('Send booking link', desk)).toBeEnabled();
      await desk.getByLabel('Full name', { exact: true }).fill(name); await desk.getByLabel('Email', { exact: true }).fill(email);
      await press(button('Send booking link', desk));
      await expect(desk.getByRole('status').filter({ hasText: `${name} is added.` })).toBeVisible();
      await buildPlans();
      return mail.link(email) as string;
    };
    const invited = await add('Meera Pillai', 'meera@example.com'), unused = await add('Arjun Rao', 'arjun@example.com');
    const row = desk.getByRole('row').filter({ hasText: 'meera@example.com' });
    await expect(row).toContainText('Sent', { timeout: 15_000 }); await expect(row).toContainText('Not booked yet');
    await keep('2-candidate-invited', desk);
    await environment.database.query(`UPDATE candidates."Invitation" SET "createdAtUtc"="createdAtUtc"-interval '8 days',"expiresAtUtc"=now()-interval '1 minute' WHERE id=$1`, [new URL(unused).pathname.split('/')[2].split('.')[0]]);
    await page.goto(unused);
    await expect(heading(/expired/i)).toBeVisible();
    await expect(button('Book this time')).toHaveCount(0);

    // 4. The volunteer books from the email, reads what is recorded and agrees. Nothing is captured before.
    await page.goto(invited);
    await press(page.getByRole('radio').first(), 'Space');
    await press(button('Book this time'));
    await expect(heading('Your interview is booked')).toBeVisible();
    await keep('3-booked');
    await press(link('Continue to consent'));
    await press(page.getByRole('checkbox', { name: /agree to be recorded/ }), 'Space'); await press(page.getByRole('checkbox', { name: /I am a volunteer/ }), 'Space');
    await press(button('Agree and continue'));

    // 5. Resume, then the waiting page until the booked time, then devices and the practice question.
    await press(link('Continue to resume'));
    const picker = page.waitForEvent('filechooser'); await press(button('Choose PDF'));
    await (await picker).setFiles({ name: 'resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from(resumePdf()) });
    await expect(page.getByText('Your resume is uploaded.', { exact: true })).toBeVisible();
    await press(link('Continue'));
    await expect(heading(/^Your interview is ready to start at \d{2}:\d{2}$/)).toBeVisible();
    await expect(button('Start interview')).toBeDisabled();
    await keep('4-waiting');
    const { rows: [{ id: sessionId, candidateId }] } = await environment.database.query('SELECT id,"candidateId" FROM candidates."InterviewSession" WHERE "scheduledStartUtc" IS NOT NULL ORDER BY "createdAtUtc" DESC LIMIT 1');
    await buildPlans(); await startIn(environment.database, sessionId, -0.1); await buildPlans();
    // The room is prepared, and the interviewer it called waits in it.
    const room = `int-${sessionId}`, calls = async () => (await livekit.dispatches.listDispatch(room)).filter(item => item.agentName === 'interviewer');
    const [call] = await calls();
    interviewer = await standInInterviewer(browser, app.baseURL, livekit, room);
    await page.reload();
    await press(link('Start interview'));
    await press(button('Allow camera and microphone'));
    await expect(page.getByText('Microphone is picking up sound', { exact: true })).toBeVisible();
    await press(button('Play test sound')); await press(button('I heard it'));
    await press(button('Answer out loud')); await press(button('Finish practice'));
    await press(button('Start interview'));

    // 6. The call: they hear and read the interviewer, ask for a repeat, drop out and come back to the same call.
    await expect(page).toHaveURL(invited + '/room');
    const listening = page.getByRole('status').filter({ hasText: 'Listening' });
    await expect(listening).toBeVisible();
    await interviewer.say('Tell me about the payments service.');
    await expect(page.getByText('Tell me about the payments service.', { exact: true })).toBeVisible();
    await press(button('Repeat the question'));
    await expect.poll(interviewer.received).toEqual(['interview.control {"type":"repeat"}']);
    await keep('5-in-the-call');
    const present = async () => (await livekit.rooms.listParticipants(room)).filter(item => item.identity.startsWith('cand-')).map(item => item.identity);
    await page.goto('about:blank'); await expect.poll(present).toEqual([]);
    await page.goto(invited + '/room'); await expect(listening).toBeVisible();
    await expect.poll(present).toEqual([`cand-${candidateId}`]);
    expect((await calls()).map(item => item.id)).toEqual([call.id]);

    // 7. The interviewer reports the end with what both said. The volunteer reads that it is over.
    const began = Date.now() - 900_000, at = (second: number) => new Date(began + second * 1000).toISOString();
    const say = (seq: number, speaker: string, text: string, kind: string, topic = 0) => ({ seq, speaker, text, startAt: at(seq * 61), endAt: at(seq * 61 + 30), interrupted: false, topicId: interviewPlan.topics[topic].id, kind });
    const transcript = [say(1, 'ai', 'Tell me about the payments service.', 'question'), say(2, 'candidate', 'I moved it to idempotent retries and measured duplicates.', 'answer'),
      say(3, 'ai', 'How do you explain a trade-off?', 'question', 1), say(4, 'candidate', 'I write the options down with one line on cost for each.', 'answer', 1)];
    const summary = { covered: [], claims: [], weakAnswers: [], openThreads: [] };
    const pushed = await fetch(`${app.baseURL}/api/internal/interviews/${sessionId}/end`, { method: 'POST',
      headers: { Authorization: `Bearer ${JSON.parse(call.metadata).agentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...JSON.parse(readFileSync('contracts/fixtures/end-push.json', 'utf8')), sessionId, startedAt: at(0), endedAt: at(900), transcript, topics: interviewPlan.topics.map(topic => ({ id: topic.id, status: 'done', crossUsed: 0, summary })) }) });
    expect(pushed.status, await pushed.clone().text()).toBe(200);
    await expect(heading('This interview has ended')).toBeVisible();
    await press(link('See what happens next and your data choices'));
    await expect(heading('Thank you, Meera')).toBeVisible();
    await keep('6-thank-you');
    const { rows: [saved] } = await environment.database.query('SELECT transcript AS entries FROM interviews."InterviewResult" WHERE "sessionId"=$1', [sessionId]);
    expect(saved.entries.map((entry: { speaker: string; startAt: string }) => [entry.speaker, new Date(entry.startAt).toISOString()])).toEqual(transcript.map(entry => [entry.speaker, entry.startAt]));

    // 8. The owner follows the list to the scorecard and reads the scores, the quote with its time and the recommendation.
    scorer.answer = { summary: 'Clear on retries and on what was measured.', competencies: rubric.competencies.map(item => ({ name: item.name, score: 4, reason: 'Gave a concrete example.', evidence: [{ seq: 2, quote: 'idempotent retries' }] })) };
    await buildPlans();
    await desk.goto(list);
    await press(link('Completed: scorecard for Meera Pillai', desk));
    const result = desk.getByRole('region', { name: 'Result' });
    await expect(result.getByRole('group', { name: 'Technical score', exact: true })).toContainText('4.0 / 5');
    await expect(result).toContainText('Strong yes');
    await expect(desk.getByRole('figure').first()).toHaveText('Said at 02:02“idempotent retries”');
    await expect(desk.getByText(/plan and rubric v2/)).toBeVisible();
    await keep('7-scorecard', desk);
  } finally { await closeAll(interviewer, candidate, owner); }
});
