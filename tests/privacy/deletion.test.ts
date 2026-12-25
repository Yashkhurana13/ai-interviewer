import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { ownerPassword } from '../../e2e/fixtures/app.mjs';
import { interviewFixture } from '../interviews/started-interview';
import { fakeRecorder } from '../recordings/fake-recorder';
import { finished, joined, roomReport } from './finished-interview';

// Contract (Done when 3): when the owner confirms a volunteer's deletion request, the live room closes
// and access ends at once, and one retried job removes every held copy: recording files and rows,
// resume, plan, transcript, scorecard, consent, closing answers, queued jobs and the name and email.
// A recording still being written, a storage failure and late reports from the room or the
// interviewer neither lose track of a file nor bring anything back.
// Regression: deleting rows before files (a failed storage call then leaves files nothing points
// to), deleting while a file is still being written (it arrives after), a late "recording ended"
// report or end push saving data again, an unconfirmed call deleting, or another candidate's data going too.
// New; closest retention.test.ts removes old files by age and consent.test.ts proves withdrawal closes
// a room. Neither removes a person's rows or handles a live recording. Real HTTP, Postgres, storage
// and LiveKit rooms; only the recorder (fake-recorder.ts) and the planner and scorer models are fakes.
test('Done when 3: a confirmed deletion closes the live room, ends access and removes every held copy for good', async () => {
  const fixture = await interviewFixture(), recorder = await fakeRecorder(fixture.livekit.env.LIVEKIT_URL);
  try {
    const live = { ...fixture.livekit.env, LIVEKIT_URL: recorder.url };
    await fixture.restart(live);
    const one = async (sql: string, values: unknown[]) => (await fixture.query(sql, values))[0];
    const stored = (Key: string) => fixture.storage.client.send(new GetObjectCommand({ Bucket: 'resumes', Key }));
    const deletions = (body?: unknown, headers: Record<string, string> = fixture.owner()) => fetch(fixture.baseURL + '/api/v1/admin/privacy/deletions',
      body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });

    // One finished and scored interview, then a second attempt that is live and being recorded.
    // Another candidate's finished interview must come through untouched.
    const bystander = await finished(fixture), first = await finished(fixture), second = await joined(fixture, first.candidateId);
    const sessions = [first.sessionId, second.sessionId], room = { name: `int-${second.sessionId}` }, identity = `cand-${second.candidateId}`;
    recorder.present.set(identity, 'PA_1');
    assert.equal((await roomReport(fixture, { event: 'participant_joined', room, participant: { identity, sid: 'PA_1' } })).status, 200);
    const [egress] = recorder.egresses;
    assert.equal(egress.filepath, `rec/${second.sessionId}/seg-PA_1.mp4`);
    // The runner had uploaded a joined file whose result never arrived: no row names it.
    const joinedFile = `rec/${first.sessionId}/recording.mp4`;
    // A segment was uploaded too, its report was lost, and LiveKit has since forgotten that egress.
    const lostSegment = `rec/${first.sessionId}/seg-PA_lost.mp4`;
    // The other candidate has a recording file in the same bucket, there before the deletion runs.
    const othersFile = `rec/${bystander.sessionId}/seg-PA_1.mp4`;
    for (const Key of [joinedFile, lostSegment, othersFile]) await fixture.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key, Body: 'video' }));
    const resumes = (await fixture.query('SELECT "resumeObjectKey" FROM candidates."InterviewSession" WHERE id=ANY($1::uuid[])', [sessions])).map(row => row.resumeObjectKey as string);
    const email = (await one('SELECT email FROM candidates."Candidate" WHERE id=$1', [first.candidateId])).email;
    const held = async () => one(`SELECT (SELECT count(*) FROM interviews."InterviewResult" WHERE "sessionId"=ANY($1::uuid[]))::int AS results,
      (SELECT count(*) FROM interviews."Scorecard" WHERE "sessionId"=ANY($1::uuid[]))::int AS scorecards,
      (SELECT count(*) FROM roles."InterviewPlan" WHERE "sessionId"=ANY($1::uuid[]) AND plan IS NOT NULL)::int AS plans,
      (SELECT count(*) FROM recordings."RecordingSegment" WHERE "sessionId"=ANY($1::uuid[]))::int AS segments,
      (SELECT count(*) FROM recordings."Recording" WHERE "sessionId"=ANY($1::uuid[]))::int AS recordings,
      (SELECT count(*) FROM candidates."ClosingFeedback" WHERE "sessionId"=ANY($1::uuid[]))::int AS feedback,
      (SELECT count(*) FROM jobs."Job" WHERE payload->>'sessionId'=ANY($2::text[]))::int AS jobs,
      (SELECT count(*) FROM candidates."InterviewSession" WHERE id=ANY($1::uuid[]) AND ("resumeText" IS NOT NULL OR "resumeObjectKey" IS NOT NULL OR consent IS NOT NULL))::int AS personal`, [sessions, sessions]);

    // The volunteer asks on the closing screen. The owner sees the request; no one else does.
    assert.equal((await fixture.candidate(first, 'closing', { action: 'delete', sessionId: first.sessionId })).status, 200);
    assert.equal((await deletions(undefined, { Cookie: first.cookie })).status, 401);
    const asked = (await (await deletions()).json()).data;
    assert.deepEqual(asked.map((item: Record<string, unknown>) => [item.candidateId, item.name, item.roleId]), [[first.candidateId, 'Meera Pillai', fixture.role]]);

    // Without the confirmation word, or for an unknown candidate, nothing is deleted.
    for (const body of [{ candidateId: first.candidateId }, { candidateId: first.candidateId, confirm: 'yes' }, { candidateId: 'x', confirm: 'delete' }, null]) {
      const refused = await deletions(body);
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.ok((await refused.json()).error.details.fieldErrors.length);
    }
    assert.equal((await deletions({ candidateId: crypto.randomUUID(), confirm: 'delete' })).status, 404);
    assert.deepEqual([await fixture.rooms(second.sessionId), (await held()).results], [1, 1]);

    // Confirmed: the live room is closed before anything else, and every way back in is refused.
    const started = await deletions({ candidateId: first.candidateId, confirm: 'delete' });
    assert.equal(started.status, 200, await started.clone().text());
    assert.deepEqual((await started.json()).data, { candidateId: first.candidateId, status: 'deleting' });
    assert.equal(await fixture.rooms(second.sessionId), 0);
    assert.equal((await fixture.candidate(first, 'closing', { action: 'rate', sessionId: first.sessionId, rating: 4 })).status, 403);
    assert.equal((await fixture.candidate(second, 'session', { action: 'join' })).status, 403);
    // The interviewer's end push is told that nothing is kept, which makes it drop its own copy.
    assert.equal((await fixture.push(second.sessionId, second.agentToken, fixture.body(second.sessionId))).status, 410);

    // The recording file is still being written: the job waits, so the file cannot arrive after the cleanup.
    const retry = async (status: number) => {
      await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='erase_candidate' AND "jobStatus"='pending'`);
      const receipt = await fixture.claim('erase_candidate'), done = await fixture.job('erase_candidate', receipt);
      assert.equal(done.status, status, await done.clone().text());
      if (status !== 200) assert.equal((await fixture.job('fail', receipt)).status, 200);
    };
    await retry(409);
    assert.deepEqual(await held(), { results: 1, scorecards: 1, plans: 2, segments: 1, recordings: 0, feedback: 1, jobs: (await held()).jobs, personal: 2 });
    // Egress finishes the file and reports it.
    Object.assign(egress, { status: 'EGRESS_COMPLETE', bytes: 5, times: ['2026-12-24T10:00:00.000Z', '2026-12-24T10:05:00.000Z'] });
    await fixture.storage.client.send(new PutObjectCommand({ Bucket: 'resumes', Key: egress.filepath, Body: 'video' }));
    const ended = { event: 'egress_ended', egressInfo: recorder.egressInfo(egress) };
    assert.equal((await roomReport(fixture, ended)).status, 200);

    // Storage is out of reach: the job fails as a whole and keeps every row that says where a file is.
    // It is tried again for as long as it takes: six failed tries here, where other jobs stop at five.
    await fixture.restart({ ...live, S3_SECRET_ACCESS_KEY: 'wrong-secret' });
    for (let tries = 0; tries < 5; tries++) await retry(503);
    assert.deepEqual([(await held()).segments, (await held()).personal], [1, 2]);
    for (const key of [...resumes, egress.filepath]) await stored(key);

    // Storage is back: the next try removes every copy.
    await fixture.restart(live);
    await retry(200);
    assert.deepEqual(await held(), { results: 0, scorecards: 0, plans: 0, segments: 0, recordings: 0, feedback: 0, jobs: 0, personal: 0 });
    for (const key of [...resumes, egress.filepath, joinedFile, lostSegment]) await assert.rejects(stored(key), key);
    const person = await one('SELECT name, email, "deletedAtUtc" FROM candidates."Candidate" WHERE id=$1', [first.candidateId]);
    assert.deepEqual([person.name, person.email, person.deletedAtUtc !== null], ['Deleted candidate', 'removed@invalid', true]);
    assert.equal((await one('SELECT count(*)::int AS n FROM candidates."Candidate" WHERE email=$1', [email])).n, 0);
    assert.equal((await one('SELECT count(*)::int AS n FROM candidates."Invitation" WHERE "candidateId"=$1 AND "revokedAtUtc" IS NULL', [first.candidateId])).n, 0);

    // Late and repeated reports change nothing: the room's reports, a rejoin, the old link and the end push.
    assert.equal((await roomReport(fixture, ended)).status, 200);
    assert.equal((await roomReport(fixture, { event: 'participant_joined', room, participant: { identity, sid: 'PA_2' } })).status, 200);
    assert.equal((await fixture.push(second.sessionId, second.agentToken, fixture.body(second.sessionId))).status, 410);
    assert.equal((await fixture.push(first.sessionId, first.agentToken, first.end)).status, 410);
    assert.equal((await first.again()).status, 403);
    assert.deepEqual(await held(), { results: 0, scorecards: 0, plans: 0, segments: 0, recordings: 0, feedback: 0, jobs: 0, personal: 0 });
    assert.equal(recorder.egresses.length, 1);

    // Scheduling: a candidate whose booking email is still waiting to be sent asks to be deleted.
    // The stored link goes with them and the waiting send is cancelled; another candidate's still goes out.
    fixture.mail.mode = 'down';
    const add = async (name: string) => {
      const address = `${name.toLowerCase()}-${crypto.randomUUID()}@example.test`;
      const added = await fetch(`${fixture.baseURL}/api/v1/roles/${fixture.role}/candidates`, { method: 'POST', headers: fixture.owner(), body: JSON.stringify({ name: `${name} Volunteer`, email: address }) });
      assert.equal((await fixture.job('send_invite', await fixture.claim('send_invite'))).status, 200);
      return { id: (await added.json()).data.candidateId as string, address };
    };
    const { id: waiting, address: waitingEmail } = await add('Waiting'), staying = await add('Staying');
    const emails = async (candidateId: string) => (await one('SELECT count(*)::int AS n, count("linkCipher")::int AS links FROM email."EmailDelivery" WHERE "candidateId"=$1', [candidateId]));
    assert.deepEqual(await emails(waiting), { n: 1, links: 1 });
    const othersEmails = await emails(bystander.candidateId);
    assert.equal((await deletions({ candidateId: waiting, confirm: 'delete' })).status, 200);
    await retry(200);
    assert.deepEqual(await emails(waiting), { n: 0, links: 0 });
    fixture.mail.mode = 'accept';
    await fixture.query(`UPDATE jobs."Job" SET "dueAtUtc"=now() WHERE type='send_invite' AND "jobStatus"='pending'`);
    // One send is left, and it is the other candidate's.
    assert.equal((await one(`SELECT count(*)::int AS n FROM jobs."Job" WHERE type='send_invite' AND "jobStatus"='pending'`)).n, 1);
    assert.equal((await fixture.job('send_invite', await fixture.claim('send_invite'))).status, 200);
    const reached = (address: string) => fixture.mail.sent.filter((item: { to: string[] }) => item.to[0] === address).length;
    assert.deepEqual([reached(waitingEmail), reached(staying.address)], [0, 1]);
    // Another candidate's email record is untouched.
    assert.deepEqual(await emails(bystander.candidateId), othersEmails); assert.equal(othersEmails.n, 1);

    // The owner's documented command signs in and makes the same calls. Without --confirm it sends nothing;
    // with it, asking again reports that the deletion is done. The request has left the owner's list.
    const command = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/privacy.ts', ...args], { input: ownerPassword, encoding: 'utf8',
      env: { PATH: process.env.PATH, APP_URL: fixture.baseURL, OWNER_EMAIL: fixture.env.OWNER_EMAIL } });
    const unconfirmed = command('delete', bystander.candidateId);
    assert.deepEqual([unconfirmed.status, unconfirmed.stdout], [1, '']);
    assert.match(unconfirmed.stderr, /cannot be undone\. Add --confirm/);
    const again = command('delete', first.candidateId, '--confirm');
    assert.equal(again.status, 0, again.stderr);
    assert.deepEqual(JSON.parse(again.stdout), { candidateId: first.candidateId, status: 'deleted' });
    assert.deepEqual(JSON.parse(command('requests').stdout), []);
    assert.deepEqual((await (await deletions()).json()).data, []);
    assert.equal((await fetch(`${fixture.baseURL}/api/v1/roles/${fixture.role}/candidates/${first.candidateId}/scorecard`, { headers: fixture.owner() })).status, 404);

    // The other candidate keeps everything.
    const kept = await one(`SELECT (SELECT count(*) FROM interviews."InterviewResult" WHERE "sessionId"=$1)::int AS results,
      (SELECT count(*) FROM interviews."Scorecard" WHERE "sessionId"=$1)::int AS scorecards, s."resumeObjectKey", s."resumeText", c.name
      FROM candidates."InterviewSession" s JOIN candidates."Candidate" c ON c.id=s."candidateId" WHERE s.id=$1`, [bystander.sessionId]);
    assert.deepEqual([kept.results, kept.scorecards, kept.name, !!kept.resumeText], [1, 1, 'Meera Pillai', true]);
    await stored(kept.resumeObjectKey);
    await stored(othersFile);
  } finally { await fixture.stop(); await recorder.close(); }
});
