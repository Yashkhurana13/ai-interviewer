-- The transcript is personal data: it is deleted with the interview's other records, never soft-deleted.
CREATE TABLE interviews."InterviewResult" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "endStatus" text NOT NULL, "endedReason" text NOT NULL,
 "startedAtUtc" timestamptz(3) NOT NULL, "endedAtUtc" timestamptz(3) NOT NULL,
 transcript jsonb NOT NULL CONSTRAINT "InterviewResult_transcript_array" CHECK (jsonb_typeof(transcript)='array'),
 topics jsonb NOT NULL CONSTRAINT "InterviewResult_topics_array" CHECK (jsonb_typeof(topics)='array'),
 events jsonb NOT NULL CONSTRAINT "InterviewResult_events_array" CHECK (jsonb_typeof(events)='array'),
 usage jsonb NOT NULL CONSTRAINT "InterviewResult_usage_array" CHECK (jsonb_typeof(usage)='array'),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "InterviewResult_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "InterviewResult_endStatus_allowed" CHECK ("endStatus" IN ('Completed','Left','Dropped','Stopped','Failed')),
 CONSTRAINT "InterviewResult_endedReason_allowed" CHECK ("endedReason" IN ('time_up','candidate_ended','abuse','agent_error','candidate_dropped')),
 CONSTRAINT "InterviewResult_ends_after_start" CHECK ("endedAtUtc" >= "startedAtUtc")
);
CREATE INDEX "idx_InterviewResult_organisationId_fk" ON interviews."InterviewResult" ("organisationId");
CREATE INDEX "idx_InterviewResult_sessionId_fk" ON interviews."InterviewResult" ("sessionId");
CREATE TRIGGER "InterviewResult_set_updated_at" BEFORE UPDATE ON interviews."InterviewResult" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE candidates."ClosingFeedback" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, rating integer, "deletionRequestedAtUtc" timestamptz(3),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "ClosingFeedback_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "ClosingFeedback_rating_range" CHECK (rating BETWEEN 1 AND 5)
);
CREATE INDEX "idx_ClosingFeedback_organisationId_fk" ON candidates."ClosingFeedback" ("organisationId");
CREATE INDEX "idx_ClosingFeedback_sessionId_fk" ON candidates."ClosingFeedback" ("sessionId");
CREATE TRIGGER "ClosingFeedback_set_updated_at" BEFORE UPDATE ON candidates."ClosingFeedback" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
