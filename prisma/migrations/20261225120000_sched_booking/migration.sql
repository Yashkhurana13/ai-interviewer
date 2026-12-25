-- A booked interview: when it starts and ends, the candidate's time zone and the key of the request that
-- booked it. A session made before booking existed has none of these and keeps its own clock.
ALTER TABLE candidates."InterviewSession"
 ADD COLUMN "scheduledStartUtc" timestamptz(3),
 ADD COLUMN "scheduledEndUtc" timestamptz(3),
 ADD COLUMN "timeZone" text,
 ADD COLUMN "bookingKey" text,
 ADD CONSTRAINT "InterviewSession_booking_complete" CHECK (num_nonnulls("scheduledStartUtc", "scheduledEndUtc", "timeZone", "bookingKey") IN (0, 4)),
 ADD CONSTRAINT "InterviewSession_booking_order" CHECK ("scheduledEndUtc" > "scheduledStartUtc");
-- Links made from now on open the booking page first. Links that already exist open the interview, as before.
ALTER TABLE candidates."Invitation" ADD COLUMN "bookingRequired" boolean NOT NULL DEFAULT false;
-- One active booking per candidate, whichever link it was made with.
CREATE UNIQUE INDEX "InterviewSession_active_booking_key" ON candidates."InterviewSession" ("organisationId", "candidateId")
 WHERE "scheduledStartUtc" IS NOT NULL AND "deletedAtUtc" IS NULL AND status IN ('Not started','In progress');
-- The capacity check reads the reservations around a proposed time.
CREATE INDEX "idx_InterviewSession_reservations" ON candidates."InterviewSession" ("organisationId", "scheduledStartUtc")
 WHERE "scheduledStartUtc" IS NOT NULL AND "deletedAtUtc" IS NULL AND status IN ('Not started','In progress');
-- A booked time never moves: emails, the reminder and the end of the call all rely on it.
CREATE FUNCTION candidates.keep_booked_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."scheduledStartUtc" IS NOT NULL AND (NEW."scheduledStartUtc" IS DISTINCT FROM OLD."scheduledStartUtc" OR NEW."scheduledEndUtc" IS DISTINCT FROM OLD."scheduledEndUtc")
 THEN RAISE EXCEPTION 'A booked interview time cannot change.' USING ERRCODE = 'check_violation'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "InterviewSession_keep_booked_time" BEFORE UPDATE ON candidates."InterviewSession" FOR EACH ROW EXECUTE FUNCTION candidates.keep_booked_time();
