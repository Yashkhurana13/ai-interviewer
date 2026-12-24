-- Scores quote the candidate's words, so the row is deleted with the transcript, never soft-deleted.
CREATE TABLE interviews."Scorecard" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "scoreStatus" text NOT NULL, partial boolean NOT NULL,
 "competencyScores" jsonb NOT NULL CONSTRAINT "Scorecard_competencyScores_array" CHECK (jsonb_typeof("competencyScores")='array'),
 "areaScores" jsonb NOT NULL CONSTRAINT "Scorecard_areaScores_object" CHECK (jsonb_typeof("areaScores")='object'),
 "overallScore" double precision, recommendation text, "failureReason" text,
 "scorerModel" text NOT NULL, "providerProfile" text NOT NULL, "promptHash" text NOT NULL,
 usage jsonb NOT NULL CONSTRAINT "Scorecard_usage_object" CHECK (jsonb_typeof(usage)='object'),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(),
 CONSTRAINT "Scorecard_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "Scorecard_scoreStatus_allowed" CHECK ("scoreStatus" IN ('scored','scoring_failed')),
 CONSTRAINT "Scorecard_recommendation_allowed" CHECK (recommendation IN ('Strong yes','Maybe','No')),
 CONSTRAINT "Scorecard_overall_range" CHECK ("overallScore" BETWEEN 1 AND 5),
 -- A partial or failed result never carries a recommendation, and a scored one always has its score.
 CONSTRAINT "Scorecard_recommendation_complete_only" CHECK (recommendation IS NULL OR (NOT partial AND "scoreStatus"='scored')),
 CONSTRAINT "Scorecard_scored_has_overall" CHECK (("scoreStatus"='scored') = ("overallScore" IS NOT NULL))
);
CREATE INDEX "idx_Scorecard_organisationId_fk" ON interviews."Scorecard" ("organisationId");
CREATE INDEX "idx_Scorecard_sessionId_fk" ON interviews."Scorecard" ("sessionId");
CREATE TRIGGER "Scorecard_set_updated_at" BEFORE UPDATE ON interviews."Scorecard" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
