import type { Client } from 'pg';

// Moves a booking so it starts `minutes` from now, with its jobs, because a test cannot wait an hour.
// The app has no way to do this: the database refuses to change a booked time while its trigger is on.
// Move it before its room is prepared: a prepared room keeps the end it was given.
export async function startIn(database: Pick<Client, 'query'>, sessionId: string, minutes: number) {
  const { start } = (await database.query('SELECT "scheduledStartUtc" AS start FROM candidates."InterviewSession" WHERE id=$1', [sessionId])).rows[0];
  const shift = Math.round(Date.now() + minutes * 60_000 - start.getTime()), by = `${shift} milliseconds`;
  await database.query('ALTER TABLE candidates."InterviewSession" DISABLE TRIGGER "InterviewSession_keep_booked_time"');
  await database.query(`UPDATE candidates."InterviewSession" SET "scheduledStartUtc"="scheduledStartUtc"+$2::interval,"scheduledEndUtc"="scheduledEndUtc"+$2::interval WHERE id=$1`, [sessionId, by]);
  await database.query('ALTER TABLE candidates."InterviewSession" ENABLE TRIGGER "InterviewSession_keep_booked_time"');
  await database.query(`UPDATE jobs."Job" SET "dueAtUtc"="dueAtUtc"+$2::interval WHERE "jobStatus"='pending' AND type IN ('send_reminder','warm_start','no_show','end_watchdog')
    AND (payload->>'sessionId'=$1 OR payload->>'deliveryId' IN (SELECT id::text FROM email."EmailDelivery" WHERE "sessionId"=$1::uuid))`, [sessionId, by]);
  return new Date(start.getTime() + shift);
}
