CREATE SCHEMA "jobs";
-- Operational queue rows are not user records; they have no account or soft-delete fields.
CREATE TABLE jobs."Job" (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  type text NOT NULL,
  "idempotencyKey" text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}',
  "jobStatus" text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  "dueAtUtc" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimToken" uuid,
  "claimExpiresAtUtc" timestamptz(3),
  "lastError" text,
  "createdAtUtc" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Job_type_length" CHECK (char_length(type) BETWEEN 1 AND 200),
  CONSTRAINT "Job_idempotencyKey_length" CHECK (char_length("idempotencyKey") BETWEEN 1 AND 200),
  CONSTRAINT "Job_payload_object" CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT "Job_jobStatus_allowed" CHECK ("jobStatus" IN ('pending','claimed','completed','failed')),
  CONSTRAINT "Job_attempts_positive" CHECK (attempts >= 0),
  CONSTRAINT "Job_lastError_length" CHECK (char_length("lastError") <= 10000),
  CONSTRAINT "Job_claim_complete" CHECK (("claimToken" IS NULL) = ("claimExpiresAtUtc" IS NULL))
);
CREATE INDEX "idx_Job_due" ON jobs."Job" ("jobStatus", "dueAtUtc");
CREATE INDEX "idx_Job_stale" ON jobs."Job" ("jobStatus", "claimExpiresAtUtc");
CREATE TRIGGER "Job_set_updated_at" BEFORE UPDATE ON jobs."Job"
FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
