import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rangeText } from '../../apps/web/src/server/core/time-zone';
import { fits, gridStarts, type SlotRules } from '../../apps/web/src/server/scheduling/slots';
import { planningFixture } from '../plans/planning-fixture';
import { interviewPlan } from '../plans/fixture';

const minute = 60_000;
// Contract (Scheduling, Done when 3): start times lie on the grid, the whole interview fits in the working
// day, and one more interview fits only while fewer than the capacity run at the same moment.
// Regression: counting every overlapping booking instead of the peak; losing the gap after an interview;
// a missing or doubled start time on the days the clocks change.
// New; the test below proves the same rules at the endpoints but cannot choose today's date.
test('Done when 3: the slot grid and the capacity rule hold across staggered bookings and clock changes', () => {
  const rules: SlotRules = { stepMinutes: 30, bufferMinutes: 10, openMinute: 9 * 60, closeMinute: 21 * 60, timeZone: 'Asia/Kolkata', minNoticeMinutes: 60, horizonDays: 14, capacity: 1 };
  const at = (value: string) => new Date(value), starts = gridStarts(rules, 2700, at('2026-12-08T04:44:00Z')).map(start => start.toISOString());
  assert.equal(starts[0], '2026-12-08T06:00:00.000Z'); // 11:30 in India: 11:00 is less than an hour away.
  assert.equal(starts.at(-1), '2026-12-22T04:30:00.000Z');
  assert.ok(starts.includes('2026-12-09T14:30:00.000Z')); // 20:00, over at 20:45.
  assert.ok(!starts.includes('2026-12-09T15:00:00.000Z')); // 20:30 would end after 21:00.

  const booked = (time: string) => ({ start: at(`2026-12-10T${time}:00Z`), end: new Date(at(`2026-12-10T${time}:00Z`).getTime() + 45 * minute) });
  const free = (time: string, capacity: number, ...others: string[]) => fits(others.map(booked), booked(time).start, 2700, { ...rules, capacity });
  assert.equal(free('09:30', 2, '09:00', '10:00'), true); // Both overlap 09:30, never at the same moment.
  assert.equal(free('09:30', 1, '09:00', '10:00'), false);
  assert.equal(free('09:30', 2, '09:00', '09:30'), false);
  assert.deepEqual([free('09:54', 1, '09:00'), free('09:55', 1, '09:00')], [false, true]); // The gap after an interview.
  assert.deepEqual([free('08:06', 1, '09:00'), free('08:05', 1, '09:00')], [false, true]); // The same gap before one.

  // New York, 01:00 to 04:00 with an hourly grid. The hour from 02:00 is skipped in March; 01:00 comes twice in November.
  const night: SlotRules = { ...rules, stepMinutes: 60, openMinute: 60, closeMinute: 4 * 60, timeZone: 'America/New_York', horizonDays: 1 };
  assert.deepEqual(gridStarts(night, 900, at('2026-03-07T12:00:00Z')).map(start => start.toISOString()), ['2026-03-08T06:00:00.000Z', '2026-03-08T07:00:00.000Z']);
  assert.deepEqual(gridStarts(night, 900, at('2026-10-31T12:00:00Z')).map(start => start.toISOString()),
    ['2026-11-01T05:00:00.000Z', '2026-11-01T06:00:00.000Z', '2026-11-01T07:00:00.000Z', '2026-11-01T08:00:00.000Z']);
  // Open from 01:30: an interview from the first 01:30 would end at the second 01:15, before opening.
  assert.deepEqual(gridStarts({ ...night, openMinute: 90 }, 2700, at('2026-10-31T12:00:00Z')).map(start => start.toISOString()), ['2026-11-01T06:30:00.000Z', '2026-11-01T07:30:00.000Z']);

  // A booked time names its end date after midnight, and both offsets when the clocks change in between.
  const range = (start: string, minutes: number, zone: string) => rangeText(at(start), new Date(at(start).getTime() + minutes * minute), zone);
  assert.equal(range('2026-12-10T09:30:00Z', 15, 'Asia/Kolkata'), 'Thu 2026-12-10, 15:00–15:15');
  assert.equal(range('2026-12-10T18:15:00Z', 45, 'Asia/Kolkata'), 'Thu 2026-12-10, 23:45–Fri 2026-12-11, 00:30');
  assert.equal(range('2026-11-01T05:30:00Z', 45, 'America/New_York'), 'Sun 2026-11-01, 01:30 UTC-04:00–01:15 UTC-05:00');
});

// Contract (Scheduling, Done when 3): a candidate books one free time with their emailed link. Requests
// that arrive together never book more interviews than the capacity, a repeated request returns the
// booking it made, and the booked time never changes.
// Regression: two candidates get the last place; a lost reply books twice or locks the candidate out;
// an off-grid, past or far-off time is accepted; an emailed link opens the interview without a booking;
// a repeated request takes the interview over after consent; a page states the role's length, not the booked one;
// a missed interview keeps its place; the link expires before the booked interview.
// New; closest tests/candidates/invitations.test.ts owns who a link admits, not times or capacity.
// Real HTTP and Postgres; requests run on the app's separate database connections.
test('Done when 3: simultaneous bookings stay within capacity, repeats are safe and the booked time is fixed', async () => {
  const f = await planningFixture(interviewPlan);
  try {
    const one = async (sql: string, values: unknown[] = []) => (await f.database.query(sql, values)).rows[0];
    const invite = async (name: string) => {
      const email = `${name.toLowerCase()}@example.test`;
      const added = await fetch(`${f.baseURL}/api/v1/roles/${f.role}/candidates`, { method: 'POST', headers: f.owner(), body: JSON.stringify({ name, email }) });
      assert.equal(added.status, 201, await added.clone().text());
      assert.equal((await f.job('send_invite', await f.claim('send_invite'))).status, 200);
      return { candidateId: (await added.json()).data.candidateId as string, token: new URL(f.mail.link(email)).pathname.split('/').at(-1)! };
    };
    type Who = Awaited<ReturnType<typeof invite>>;
    const get = async (path: string, query: Record<string, string>, cookie = '') => fetch(`${f.baseURL}/api/v1/candidate/${path}?${new URLSearchParams(query)}`, { headers: { Cookie: cookie } });
    const free = async (who: Who, range = {}) => (await (await get('slots', { token: who.token, ...range })).json()).data.starts as string[];
    const book = (who: Who, start: string, { key = crypto.randomUUID() as string, cookie = '', timeZone = 'America/New_York', origin = f.baseURL } = {}) => fetch(`${f.baseURL}/api/v1/candidate/booking`, { method: 'POST',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify({ token: who.token, start, timeZone }) });
    const sessions = async (who: Who) => (await one('SELECT count(*)::int AS n FROM candidates."InterviewSession" WHERE "candidateId"=$1', [who.candidateId])).n;
    const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0];
    const later = (start: string, minutes: number) => new Date(new Date(start).getTime() + minutes * minute).toISOString();

    // Two candidates ask for the same time at once. One place: one booking, and the other is told.
    const [meera, arjun, divya] = [await invite('Meera'), await invite('Arjun'), await invite('Divya')];
    const offered = await free(meera), wanted = offered.find((start, index) => index > 4 && offered.includes(later(start, 30)) && offered.includes(later(start, -30)))!;
    assert.ok(offered.every(start => new Date(start).getTime() >= Date.now() + 59 * minute && [0, 30].includes(new Date(start).getUTCMinutes())));
    const raceKey = crypto.randomUUID(), race = await Promise.all([book(meera, wanted, { key: raceKey }), book(arjun, wanted, { key: raceKey })]);
    assert.deepEqual(race.map(response => response.status).sort(), [201, 409]);
    const [winner, loser] = race[0].status === 201 ? [meera, arjun] : [arjun, meera], [won, lost] = race[0].status === 201 ? race : [race[1], race[0]];
    assert.match((await lost.json()).error.message, /just booked by someone else/);
    assert.deepEqual([await sessions(winner), await sessions(loser)], [1, 0]);
    // The time is gone from the list; the ones next to it stay, because 15 minutes and the gap fit in 30.
    const after = await free(loser, { from: later(wanted, -30), to: later(wanted, 31) });
    assert.deepEqual(after, [later(wanted, -30), later(wanted, 30)]);

    // Whoever holds the winning link can read the booking until consent; the booked browser keeps its access.
    const winnerCookie = cookieOf(won), mine = (await (await get('me', { token: winner.token }, winnerCookie)).json()).data;
    assert.deepEqual(mine.booking, { scheduledStart: wanted, endAt: later(wanted, 15), timeZone: 'America/New_York' });
    assert.deepEqual([mine.role, mine.ready], ['Backend engineer', { consent: false, resume: false }]);
    // Another time for the same candidate is refused, from this browser or another.
    for (const cookie of [winnerCookie, '']) { const again = await book(winner, later(wanted, 30), { cookie }); assert.equal(again.status, 409); assert.match((await again.json()).error.message, /already booked/); }
    assert.equal(await sessions(winner), 1);

    // The reply is lost. The same request again, without the cookie it carried, returns the same booking and access.
    const key = crypto.randomUUID(), first = await book(loser, later(wanted, 30), { key }), repeat = await book(loser, later(wanted, 30), { key });
    assert.deepEqual([first.status, repeat.status], [201, 201]);
    assert.deepEqual((await repeat.json()).data, (await first.json()).data); assert.equal(await sessions(loser), 1);
    // The same request twice at the same moment makes one booking too.
    const double = await invite('Farhan'), doubleKey = crypto.randomUUID();
    const both = await Promise.all([book(double, later(wanted, -30), { key: doubleKey }), book(double, later(wanted, -30), { key: doubleKey })]);
    assert.deepEqual(both.map(response => response.status), [201, 201]); assert.equal(await sessions(double), 1);

    // Times and details that cannot be booked.
    const last = offered.at(-1)!;
    for (const start of [later(wanted, 5), new Date(Date.now() - 60 * minute).toISOString(), later(last, 7 * 1440)]) assert.equal((await book(divya, start)).status, 409, start);
    for (const [response, field] of [[await book(divya, 'tomorrow'), 'start'], [await book(divya, last, { timeZone: 'Mars/Base' }), 'timeZone'], [await book(divya, last, { timeZone: '+05:30' }), 'timeZone'], [await book(divya, last, { key: '' }), 'Idempotency-Key']] as const) {
      assert.equal(response.status, 400); assert.deepEqual((await response.json()).error.details.fieldErrors.map((item: { field: string }) => item.field), [field]);
    }
    assert.equal((await book(divya, last, { origin: 'https://other.example' })).status, 403);
    assert.equal((await book({ ...divya, token: divya.token.slice(0, -4) + '0000' }, last)).status, 403);
    // The link alone does not open the interview: a time comes first.
    const open = (who: Who, cookie = '') => fetch(`${f.baseURL}/api/v1/candidate/consent`, { method: 'POST', headers: { Origin: f.baseURL, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'open', token: who.token }) });
    assert.equal((await open(divya)).status, 409); assert.equal(await sessions(divya), 0);

    // The link would run out before the interview, so booking makes it last until a day after the end. The time is then fixed.
    await f.database.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()+interval '10 minutes' WHERE "candidateId"=$1`, [divya.candidateId]);
    assert.equal((await book(divya, last)).status, 201);
    assert.equal((await one('SELECT "expiresAtUtc" AS at FROM candidates."Invitation" WHERE "candidateId"=$1', [divya.candidateId])).at.toISOString(), later(last, 15 + 1440));
    await assert.rejects(f.database.query(`UPDATE candidates."InterviewSession" SET "scheduledEndUtc"="scheduledEndUtc"+interval '5 minutes' WHERE "candidateId"=$1`, [divya.candidateId]), /cannot change/);
    // Changing the role's length later does not move it either.
    await f.database.query('UPDATE roles."Role" SET "durationSeconds"=2700 WHERE id=$1', [f.role]);
    const kept = (await (await get('me', { token: divya.token })).json()).data;
    assert.deepEqual([kept.booking.endAt, kept.durationSeconds], [later(last, 15), 900]);
    const terms = await (await fetch(`${f.baseURL}/i/${divya.token}`)).text();
    assert.match(terms, /About (<!-- -->)?15(<!-- -->)? minutes/); assert.match(terms, />15(<!-- -->)?-minute interview/);
    await f.database.query('UPDATE roles."Role" SET "durationSeconds"=900 WHERE id=$1', [f.role]);

    // Booked on a phone, continued on a computer: the interview moves until the candidate agrees, then stays.
    const phone = winnerCookie, opened = await open(winner), computer = cookieOf(opened);
    const { sessionId, disclosure } = (await opened.json()).data;
    const accept = (cookie: string) => fetch(`${f.baseURL}/api/v1/candidate/consent`, { method: 'POST', headers: { Origin: f.baseURL, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept', token: winner.token, sessionId, version: disclosure.version, recording: true, processing: true }) });
    assert.equal((await accept(phone)).status, 403); assert.equal((await accept(computer)).status, 200);
    assert.equal((await open(winner, phone)).status, 403); assert.equal((await get('me', { token: winner.token })).status, 403);
    // Repeating the booking request elsewhere no longer lets anyone in. The computer still gets its booking back.
    assert.equal((await book(winner, wanted, { key: raceKey })).status, 403); assert.equal((await book(winner, wanted, { key: raceKey, cookie: phone })).status, 403);
    const same = await book(winner, wanted, { key: raceKey, cookie: computer });
    assert.equal(same.status, 201); assert.equal((await same.json()).data.scheduledStart, wanted);
    assert.equal((await get('me', { token: winner.token }, computer)).status, 200);
    // Agreed and early: the call does not open before the booked start.
    const early = await fetch(`${f.baseURL}/api/v1/candidate/session`, { method: 'POST', headers: { Origin: f.baseURL, Cookie: computer, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'join', token: winner.token }) });
    assert.equal(early.status, 409); assert.match((await early.json()).error.message, /has not started yet/);

    // A missed interview gives its place back. An expired link books nothing.
    const reader = await invite('Rohit');
    assert.ok(!(await free(reader)).includes(last));
    await f.database.query(`UPDATE candidates."InterviewSession" SET status='Missed', "endedAtUtc"=now() WHERE "candidateId"=$1`, [divya.candidateId]);
    assert.ok((await free(reader)).includes(last));
    await f.database.query(`UPDATE candidates."Invitation" SET "expiresAtUtc"=now()-interval '1 second' WHERE "candidateId"=$1`, [reader.candidateId]);
    assert.deepEqual([(await book(reader, last)).status, (await get('slots', { token: reader.token })).status], [403, 403]);

    // Capacity 2, a start every 15 minutes: of three requests at once two get the time. Between two bookings
    // half an hour apart a third still fits, because the first is over before the last begins.
    const [a, b, c, d, e, g] = [await invite('Asha'), await invite('Bilal'), await invite('Chen'), await invite('Dev'), await invite('Esha'), await invite('Gita')];
    await f.restart({ MAX_CONCURRENT_INTERVIEWS: '2', SLOT_STEP_MINUTES: '15' });
    const wide = await free(a), busy = wide.find(start => new Date(start).getTime() > new Date(wanted).getTime() + 2 * 1440 * minute && wide.includes(later(start, 180)))!, second = later(busy, 120);
    const three = await Promise.all([book(a, busy), book(b, busy), book(c, busy)]);
    assert.deepEqual(three.map(response => response.status).sort(), [201, 201, 409]);
    assert.deepEqual([(await book(d, second)).status, (await book(e, later(second, 30))).status], [201, 201]);
    assert.equal((await book(g, later(second, 15))).status, 201);
  } finally { await f.stop(); }
});
