CREATE SCHEMA IF NOT EXISTS recordings;
-- Recording files are erased after the retention period, so these rows are hard-deleted with them.
CREATE TABLE recordings."RecordingSegment" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "egressId" text NOT NULL, "objectKey" text NOT NULL,
 "startedAtUtc" timestamptz(3), "endedAtUtc" timestamptz(3), "sizeBytes" bigint, "segmentStatus" text NOT NULL DEFAULT 'recording',
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "RecordingSegment_egressId_key" UNIQUE ("egressId"),
 CONSTRAINT "RecordingSegment_egressId_length" CHECK (char_length("egressId") BETWEEN 1 AND 200),
 CONSTRAINT "RecordingSegment_objectKey_length" CHECK (char_length("objectKey") BETWEEN 1 AND 500),
 CONSTRAINT "RecordingSegment_sizeBytes_positive" CHECK ("sizeBytes" >= 0),
 CONSTRAINT "RecordingSegment_segmentStatus_allowed" CHECK ("segmentStatus" IN ('recording','ended','failed'))
);
CREATE INDEX "idx_RecordingSegment_organisationId_fk" ON recordings."RecordingSegment" ("organisationId");
CREATE INDEX "idx_RecordingSegment_sessionId_fk" ON recordings."RecordingSegment" ("sessionId");
CREATE TRIGGER "RecordingSegment_set_updated_at" BEFORE UPDATE ON recordings."RecordingSegment" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TABLE recordings."Recording" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "objectKey" text, "durationSeconds" integer NOT NULL,
 gaps jsonb NOT NULL CONSTRAINT "Recording_gaps_array" CHECK (jsonb_typeof(gaps)='array'), "recordingStatus" text NOT NULL,
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "Recording_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "Recording_objectKey_length" CHECK (char_length("objectKey") BETWEEN 1 AND 500),
 CONSTRAINT "Recording_durationSeconds_positive" CHECK ("durationSeconds" >= 0),
 CONSTRAINT "Recording_recordingStatus_allowed" CHECK ("recordingStatus" IN ('stitched','segments_only')),
 CONSTRAINT "Recording_stitched_has_file" CHECK (("recordingStatus"='stitched') = ("objectKey" IS NOT NULL))
);
CREATE INDEX "idx_Recording_organisationId_fk" ON recordings."Recording" ("organisationId");
CREATE INDEX "idx_Recording_sessionId_fk" ON recordings."Recording" ("sessionId");
CREATE TRIGGER "Recording_set_updated_at" BEFORE UPDATE ON recordings."Recording" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- Webhook replay protection. Operational rows with no personal data.
CREATE TABLE recordings."LivekitEvent" (
 id text PRIMARY KEY CONSTRAINT "LivekitEvent_id_length" CHECK (char_length(id) BETWEEN 1 AND 200),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX "idx_LivekitEvent_createdAtUtc" ON recordings."LivekitEvent" ("createdAtUtc");
