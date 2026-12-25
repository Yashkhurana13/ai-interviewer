import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

// Contract (Scheduling, Done when 4): a booking saves its confirmation, reminder, room preparation, no-show
// check and end check with exact due times. The confirmation shows the candidate's own time and UTC with a
// working link. When it cannot be sent, the booking stays and the candidate is told.
// Regression: a mail failure undoes or hides the booking; a reminder or room is due at the wrong time or is
// given to a runner that cannot do it yet; a job carries the link; the link stays stored after the last email.
// New; closest tests/email/delivery.test.ts owns retries of the invitation, tests/scheduling/booking.test.ts the
// booking rules. Real HTTP, Postgres and job endpoints; only the mail service is a stand-in.
test('Done when 4: a booking confirms by email in local time and UTC and keeps its timed work, even when mail fails', async () => {
  const f = await planningFixture(interviewPlan);
  try {
    const rows = async (sql: string, values: unknown[] = []) => (await f.database.query(sql, values)).rows;
    const run = async (type: string) => assert.equal((await f.job(type, await f.claim(type))).status, 200);
    const book = async (name: string, index: number) => {
      const email = `${name.toLowerCase()}@example.test`;
      const added = await fetch(`${f.baseURL}/api/v1/roles/${f.role}/candidates`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ name, email }) });
      assert.equal(added.status, 201); await run('send_invite');
      const link = f.mail.link(email) as string, token = new URL(link).pathname.split('/').at(-1)!;
      const { starts } = (await (await fetch(`${f.baseURL}/api/v1/candidate/slots?token=${token}`)).json()).data;
      const response = await fetch(`${f.baseURL}/api/v1/candidate/booking`, { method: 'POST', headers: { Origin: f.baseURL, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ token, start: starts[index], timeZone: 'America/New_York' }) });
      assert.equal(response.status, 201, await response.clone().text());
      const me = async () => (await (await fetch(`${f.baseURL}/api/v1/candidate/me?token=${token}`)).json()).data;
      const [session] = await rows('SELECT s.id FROM candidates."InterviewSession" s JOIN candidates."Candidate" c ON c.id=s."candidateId" WHERE c.email=$1', [email]);
      return { email, link, token, me, sessionId: session.id as string, start: new Date(starts[index]) };
    };

    const meera = await book('Meera', 6), end = meera.start.getTime() + 900_000;
    assert.equal((await meera.me()).confirmationEmail, 'queued');
    const jobs = await rows(`SELECT type, "dueAtUtc", payload FROM jobs."Job" WHERE payload->>'sessionId'=$1 OR payload->>'deliveryId' IN (SELECT id::text FROM email."EmailDelivery" WHERE "sessionId"=$1::uuid)`, [meera.sessionId]);
    const due = Object.fromEntries(jobs.map(job => [job.type, job.dueAtUtc.getTime() - meera.start.getTime()]));
    assert.ok(due.send_booking_confirmation < 0 && jobs.find(job => job.type === 'send_booking_confirmation')!.dueAtUtc <= new Date());
    delete due.send_booking_confirmation;
    assert.deepEqual(due, { send_reminder: -600_000, warm_start: -300_000, no_show: 900_000, end_watchdog: 900_000 + 300_000 });
    assert.ok(!JSON.stringify(jobs).includes(meera.token.split('.')[1]));
    // The invitation's stored link is no longer needed once a time is booked.
    assert.deepEqual((await rows('SELECT kind FROM email."EmailDelivery" WHERE "invitationId"=$1 AND "linkCipher" IS NOT NULL ORDER BY kind', [meera.token.split('.')[0]])).map(row => row.kind), ['booking_confirmation', 'reminder']);

    await run('send_booking_confirmation');
    assert.equal((await meera.me()).confirmationEmail, 'sent');
    const email = f.mail.sent.filter((item: { to: string[] }) => item.to[0] === meera.email).at(-1);
    const clock = (at: number, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
    const day = (at: number, timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(at), start = meera.start.getTime();
    assert.ok(email.subject.startsWith('Booked: your interview on ')); assert.ok(email.subject.includes(`${day(start, 'America/New_York')} at ${clock(start, 'America/New_York')}`));
    for (const zone of ['America/New_York', 'UTC']) assert.ok(email.text.includes(`${day(start, zone)}, ${clock(start, zone)}–${clock(end, zone)}`), zone);
    assert.match(email.text, /Eastern (Standard|Daylight) Time/); assert.ok(email.text.includes(meera.link)); assert.ok(email.html.includes(meera.link));
    assert.deepEqual((await rows('SELECT kind FROM email."EmailDelivery" WHERE "invitationId"=$1 AND "linkCipher" IS NOT NULL', [meera.token.split('.')[0]])).map(row => row.kind), ['reminder']);

    // Reminder and room preparation have no handler yet: even when due they stay saved and are not handed out.
    await rows(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type IN ('send_reminder','warm_start')`);
    await assert.rejects(f.claim('send_reminder'), /Expected queued job/);
    assert.deepEqual((await rows(`SELECT DISTINCT "jobStatus", attempts FROM jobs."Job" WHERE type IN ('send_reminder','warm_start')`)), [{ jobStatus: 'pending', attempts: 0 }]);

    // The mail service is down for good. The booking stays, and the candidate's page says the email failed.
    const arjun = await book('Arjun', 9);
    f.mail.mode = 'down';
    for (let count = 0; count < 3; count++) { await run('send_booking_confirmation'); await rows(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='send_booking_confirmation' AND "jobStatus"='pending'`); }
    const told = await arjun.me();
    assert.deepEqual([told.confirmationEmail, told.booking.scheduledStart], ['failed', arjun.start.toISOString()]);
  } finally { await f.stop(); }
});
