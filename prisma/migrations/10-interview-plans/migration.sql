ALTER TABLE candidates."InterviewSession" ADD COLUMN "resumeUploadedAtUtc" timestamptz(3);
-- A fresh install reaches this migration before the dated resume-storage migration.
-- Existing installations can already have resume data, which keeps its prior change time.
UPDATE candidates."InterviewSession" s SET "resumeUploadedAtUtc"="updatedAtUtc" WHERE to_jsonb(s)->>'resumeText' IS NOT NULL;
CREATE INDEX "idx_InterviewSession_resumeUploadedAtUtc" ON candidates."InterviewSession" ("resumeUploadedAtUtc");
CREATE TABLE roles."InterviewPlan" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "rubricVersionId" uuid NOT NULL CONSTRAINT "InterviewPlan_rubricVersionId_fkey" REFERENCES roles."RoleRubricVersion"(id) ON DELETE RESTRICT, plan jsonb,
 usage jsonb NOT NULL CONSTRAINT "InterviewPlan_usage_object" CHECK (jsonb_typeof(usage)='object'),
 "plannerModel" text NOT NULL, "promptHash" text NOT NULL, "providerProfile" text NOT NULL,
 "durationMilliseconds" integer NOT NULL, "expiresAtUtc" timestamptz(3) NOT NULL,
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "deletedAtUtc" timestamptz(3),
 CONSTRAINT "InterviewPlan_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "InterviewPlan_plan_object" CHECK (jsonb_typeof(plan)='object'),
 CONSTRAINT "InterviewPlan_plannerModel_length" CHECK (char_length("plannerModel") BETWEEN 1 AND 200),
 CONSTRAINT "InterviewPlan_promptHash_length" CHECK (char_length("promptHash") BETWEEN 1 AND 200),
 CONSTRAINT "InterviewPlan_providerProfile_allowed" CHECK ("providerProfile" IN ('dev','showcase')),
 CONSTRAINT "InterviewPlan_durationMilliseconds_positive" CHECK ("durationMilliseconds">=0)
);
CREATE INDEX "idx_InterviewPlan_organisationId_fk" ON roles."InterviewPlan" ("organisationId");
CREATE INDEX "idx_InterviewPlan_sessionId_fk" ON roles."InterviewPlan" ("sessionId");
CREATE INDEX "idx_InterviewPlan_rubricVersionId_fk" ON roles."InterviewPlan" ("rubricVersionId");
CREATE INDEX "idx_InterviewPlan_expiresAtUtc" ON roles."InterviewPlan" ("expiresAtUtc");
CREATE INDEX "idx_InterviewPlan_list" ON roles."InterviewPlan" ("organisationId", "updatedAtUtc" DESC, id DESC) WHERE "deletedAtUtc" IS NULL;
CREATE TRIGGER "InterviewPlan_set_updated_at" BEFORE UPDATE ON roles."InterviewPlan" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
