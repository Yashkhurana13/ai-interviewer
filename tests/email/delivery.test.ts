import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { configuration } from '../../apps/web/src/server/core/config';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

// Contract (Scheduling, Done when 2): adding a candidate queues one booking email. The recruiter sees
// Queued, Sent or Not sent. A mail service that is down is tried three times; Retry then sends the same
// link to the same candidate. An accepted email is never sent twice, and a link that has expired or
// been replaced is never sent at all.
// Regression: a lost reply or a second Retry emails the candidate twice; Retry adds a second candidate
// or a new link; a refused address is tried forever; a dead link is emailed; the link is readable in
// the delivery log; another role's owner path can trigger a send.
// New; closest tests/candidates/invitations.test.ts proves who a link admits and that a repeated
// request adds nobody, and tests/jobs/worker.test.ts proves the queue's own retries. Neither covers
// what the mail service answers. Real HTTP, Postgres and job endpoints; only the mail service is a
// stand-in (e2e/fixtures/mail.mjs). A later try is made due by moving the job's due time, as the clock would.
test('Done when 2: a booking email is retried, reported and resent without a second candidate, email or dead link', async () => {
  const f = await planningFixture(interviewPlan);
  try {
    let candidates = `${f.baseURL}/api/v1/roles/${f.role}/candidates`;
    const add = async (name: string) => {
      const response = await fetch(candidates, { method: 'POST', headers: f.owner(), body: JSON.stringify({ name, email: `${name.toLowerCase()}@example.test` }) });
      assert.equal(response.status, 201, await response.clone().text());
      return { id: (await response.json()).data.candidateId as string, email: `${name.toLowerCase()}@example.test` };
    };
    const retry = (id: string, headers: Record<string, string> = f.owner(), role = f.role) => fetch(`${f.baseURL}/api/v1/roles/${role}/candidates/${id}/invitation/retry`, { method: 'POST', headers });
    // Runs the send job that is due now. Throws when none is due.
    const send = async () => { const done = await f.job('send_invite', await f.claim('send_invite')); assert.equal(done.status, 200, await done.clone().text()); };
    const laterTryIsDue = () => f.database.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='send_invite' AND "jobStatus"='pending'`);
    const listed = async (id: string) => (await (await fetch(candidates, { headers: f.owner() })).json()).data.items.find((item: { id: string }) => item.id === id).bookingEmail;
    const row = async (id: string) => (await f.database.query('SELECT * FROM email."EmailDelivery" WHERE "candidateId"=$1', [id])).rows[0];
    const emailsTo = (email: string) => f.mail.sent.filter((item: { to: string[] }) => item.to[0] === email);

    // The mail service is down. Three tries, spaced out, then the recruiter is told.
    f.mail.mode = 'down';
    const meera = await add('Meera');
    assert.equal((await listed(meera.id)).status, 'queued');
    await send();
    assert.deepEqual([(await listed(meera.id)).status, (await row(meera.id)).attempts], ['queued', 1]);
    await assert.rejects(send(), /Expected queued job/); // The next try waits its turn.
    await laterTryIsDue(); await send(); await laterTryIsDue(); await send();
    assert.deepEqual(await listed(meera.id).then(email => [email.status, email.reason]), ['failed', 'unavailable']);
    assert.equal(f.mail.requests, 3); await laterTryIsDue(); await assert.rejects(send(), /Expected queued job/);

    // Retry is the owner's, for a candidate of this role, with a retry key.
    const otherRole = (await f.database.query(`INSERT INTO roles."Role" ("organisationId",title,"jobDescription",seniority,"durationSeconds","createdByAccountId","modifiedByAccountId")
      SELECT "organisationId",'Other role','Build','SDE 2',900,"createdByAccountId","modifiedByAccountId" FROM roles."Role" WHERE id=$1 RETURNING id`, [f.role])).rows[0].id;
    const { 'Idempotency-Key': _, ...keyless } = f.owner();
    assert.equal((await retry(meera.id, { ...f.owner(), Cookie: '' })).status, 401);
    assert.equal((await retry(meera.id, { ...f.owner(), Origin: 'https://other.example' })).status, 403);
    assert.equal((await retry(meera.id, f.owner(), otherRole)).status, 404);
    assert.equal((await retry(crypto.randomUUID())).status, 404);
    const refused = await retry(meera.id, keyless);
    assert.equal(refused.status, 400); assert.equal((await refused.json()).error.details.fieldErrors[0].field, 'Idempotency-Key');
    assert.equal((await listed(meera.id)).status, 'failed');

    // The service is back. Retry sends the same link once; a double click and a later Retry send nothing more.
    f.mail.mode = 'accept';
    const key = f.owner();
    for (const response of [await retry(meera.id, key), await retry(meera.id, key), await retry(meera.id)]) {
      assert.equal(response.status, 200); assert.equal((await response.json()).data.emailStatus, 'queued');
    }
    await send(); await assert.rejects(send(), /Expected queued job/);
    const sent = await row(meera.id), invitations = (await f.database.query('SELECT id FROM candidates."Invitation" WHERE "candidateId"=$1', [meera.id])).rows;
    assert.equal(sent.deliveryStatus, 'sent'); assert.ok(sent.providerReceipt); assert.ok(sent.sentAtUtc);
    assert.equal(invitations.length, 1); assert.equal(emailsTo(meera.email).length, 1);
    assert.equal((await f.database.query('SELECT count(*)::int AS n FROM candidates."Candidate" WHERE email=$1', [meera.email])).rows[0].n, 1);
    const link = f.mail.link(meera.email);
    assert.ok(link.includes(`/i/${invitations[0].id}.`));
    // The email says what it is for, shows the full link as text and gives the expiry in local time and UTC.
    const [email] = emailsTo(meera.email);
    assert.equal(email.subject, `Book your interview for Backend engineer at ${f.env.ORGANISATION_NAME}`);
    assert.deepEqual([email.from, email.reply_to], [f.env.RESEND_FROM, f.env.INTERVIEW_REPLY_TO]);
    assert.match(email.text, /Hi Meera,/); assert.match(email.html, />Pick a time<\/a>/);
    assert.match(email.text, /This link works until \d{4}-\d\d-\d\d \d\d:\d\d India Standard Time \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/);
    // The log keeps the link encrypted, and the recruiter's list has no link and no receipt.
    const secret = link.split('.').at(-1)!;
    assert.ok(!JSON.stringify(sent).includes(secret)); assert.ok(sent.linkCipher);
    assert.deepEqual(Object.keys(await listed(meera.id)).sort(), ['atUtc', 'reason', 'status']);
    // Sent stays sent: Retry on it changes nothing.
    const noop = await retry(meera.id);
    assert.equal((await noop.json()).data.emailStatus, 'sent'); await assert.rejects(send(), /Expected queued job/);
    assert.equal(emailsTo(meera.email).length, 1);

    // The service takes the email but its reply is lost. The next try does not email the candidate again.
    f.mail.mode = 'lose-reply';
    const arjun = await add('Arjun');
    await send();
    assert.deepEqual([(await row(arjun.id)).deliveryStatus, emailsTo(arjun.email).length], ['queued', 1]);
    await laterTryIsDue(); await send();
    assert.deepEqual([(await row(arjun.id)).deliveryStatus, emailsTo(arjun.email).length], ['sent', 1]);

    // The role is renamed before that reply is settled: the same words are repeated, or the service would refuse them.
    f.mail.mode = 'lose-reply';
    const leela = await add('Leela');
    await send();
    await f.database.query(`UPDATE roles."Role" SET title='Platform engineer' WHERE id=$1`, [f.role]);
    await laterTryIsDue(); await send();
    assert.deepEqual([(await row(leela.id)).deliveryStatus, emailsTo(leela.email).length], ['sent', 1]);
    // The service forgets a key after a day. An email it may have taken is then never sent again.
    f.mail.mode = 'lose-reply';
    const omar = await add('Omar');
    await send(); f.mail.mode = 'down'; await laterTryIsDue(); await send(); await laterTryIsDue(); await send();
    assert.equal((await listed(omar.id)).reason, 'unavailable');
    f.mail.mode = 'accept'; f.mail.forget();
    await f.database.query(`UPDATE email."EmailDelivery" SET "firstUnclearAtUtc"=now()-interval '23 hours 1 minute' WHERE "candidateId"=$1`, [omar.id]);
    assert.equal((await listed(omar.id)).reason, 'unconfirmed'); assert.equal((await retry(omar.id)).status, 409);
    assert.equal(emailsTo(omar.email).length, 1);

    // The day's emails are used up: the service took nothing, so Retry still sends days later, with the words of that day.
    f.mail.mode = 'busy';
    const priya = await add('Priya');
    await send(); await laterTryIsDue(); await send(); await laterTryIsDue(); await send();
    assert.deepEqual([(await listed(priya.id)).reason, (await row(priya.id)).firstUnclearAtUtc], ['unavailable', null]);
    f.mail.mode = 'accept'; assert.equal((await retry(priya.id)).status, 200); await send();
    assert.deepEqual([(await row(priya.id)).deliveryStatus, emailsTo(priya.email).length], ['sent', 1]);

    // Our own settings are refused: the recruiter is told that, not that the address is wrong. Once they are
    // fixed, Retry sends. The same Retry sent again after its try failed does not show it as sending.
    f.mail.mode = 'setup';
    const noor = await add('Noor'); await send();
    assert.deepEqual(await listed(noor.id).then(email => [email.status, email.reason]), ['failed', 'setup']);
    const same = f.owner(); await retry(noor.id, same); await send();
    assert.equal((await (await retry(noor.id, same)).json()).data.emailStatus, 'failed');
    assert.equal((await listed(noor.id)).status, 'failed');
    f.mail.mode = 'accept'; await retry(noor.id); await send();
    assert.deepEqual([(await listed(noor.id)).status, emailsTo(noor.email).length], ['sent', 1]);

    // A refused address is not tried again by itself.
    f.mail.mode = 'reject';
    const typo = await add('Divya');
    await send();
    assert.deepEqual(await listed(typo.id).then(email => [email.status, email.reason]), ['failed', 'rejected']);
    await laterTryIsDue(); await assert.rejects(send(), /Expected queued job/);

    // A link that was replaced before its email went out is not sent, and cannot be retried.
    f.mail.mode = 'accept';
    const replaced = await add('Farhan');
    assert.equal((await fetch(`${candidates}/${replaced.id}/invitations`, { method: 'POST', headers: f.owner(), body: '{}' })).status, 201);
    await send();
    // The list speaks of the link in use, which was copied; the dead one's email is not shown.
    assert.equal(await listed(replaced.id), null);
    assert.deepEqual([(await row(replaced.id)).failureReason, (await row(replaced.id)).linkCipher], ['expired', null]); assert.equal(emailsTo(replaced.email).length, 0);
    assert.equal((await retry(replaced.id)).status, 409);

    // A link that expired while its email waited is not sent either. Seven days pass.
    f.mail.mode = 'down';
    const slow = await add('Rohit');
    await send(); f.mail.mode = 'accept';
    await f.database.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval '1 second' WHERE "candidateId"=$1`, [slow.id]);
    await f.database.query(`UPDATE email."EmailDelivery" SET "linkExpiresAtUtc"=now()-interval '1 second' WHERE "candidateId"=$1`, [slow.id]);
    await laterTryIsDue(); await send();
    assert.deepEqual(await listed(slow.id).then(email => [email.status, email.reason]), ['failed', 'expired']);
    assert.equal(emailsTo(slow.email).length, 0); assert.equal((await retry(slow.id)).status, 409);

    // The daily sweep removes the stored link of an expired invitation. The status and receipt stay.
    await f.database.query(`UPDATE email."EmailDelivery" SET "linkExpiresAtUtc"=now()-interval '1 second' WHERE "candidateId"=$1`, [meera.id]);
    await f.database.query(`UPDATE jobs."Job" SET "idempotencyKey"='previous:'||id WHERE type='retention_sweep'`);
    assert.equal((await f.job('retention_sweep', await f.claim('retention_sweep'))).status, 200);
    const swept = await row(meera.id);
    assert.deepEqual([swept.linkCipher, swept.deliveryStatus, swept.providerReceipt], [null, 'sent', sent.providerReceipt]);
    assert.ok((await row(arjun.id)).linkCipher);

    // The email key is changed while an email waits: it ends as Not sent instead of trying for ever.
    const kiran = await add('Kiran');
    await f.restart({ EMAIL_DELIVERY_KEY: crypto.randomUUID() }); candidates = `${f.baseURL}/api/v1/roles/${f.role}/candidates`; await send();
    assert.deepEqual(await listed(kiran.id).then(email => [email.status, email.reason]), ['failed', 'unreadable']);
    assert.equal((await retry(kiran.id)).status, 409); assert.equal(emailsTo(kiran.email).length, 0);
  } finally { await f.stop(); }
});

// Contract: production does not start with the public sample key, which would protect no stored link.
// New; no test covered production settings. The sample is read from .env.example, so changing it there is noticed.
test('production refuses the sample key for stored links', () => {
  const sample = readFileSync('.env.example', 'utf8').match(/^EMAIL_DELIVERY_KEY=(.+)$/m)![1], before = process.env;
  const settings = { DATABASE_URL: 'postgresql://a:b@db.example.test/a', AUTH_URL: 'https://interviews.example.test', AUTH_SECRET: 's'.repeat(32), APP_ENV: 'production',
    OWNER_PASSWORD_HASH: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2g', ORGANISATION_ID: crypto.randomUUID(), ORGANISATION_NAME: 'Example', OWNER_EMAIL: 'owner@example.test',
    LIVEKIT_URL: 'wss://rooms.example.test', LIVEKIT_API_KEY: 'key', LIVEKIT_API_SECRET: 'secret', RESEND_API_KEY: 'key', RESEND_FROM: 'Example <hi@example.test>', INTERVIEW_REPLY_TO: 'hi@example.test' };
  try {
    process.env = { ...settings, EMAIL_DELIVERY_KEY: 'k'.repeat(32) } as never; assert.equal(configuration().APP_ENV, 'production');
    process.env = { ...settings, EMAIL_DELIVERY_KEY: sample } as never; assert.throws(() => configuration(), /EMAIL_DELIVERY_KEY is still the sample value/);
  } finally { process.env = before; }
});
