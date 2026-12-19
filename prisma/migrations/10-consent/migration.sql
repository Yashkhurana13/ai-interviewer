ALTER TABLE candidates."InterviewSession" ADD COLUMN consent JSONB;
ALTER TABLE candidates."InterviewSession" ADD CONSTRAINT "InterviewSession_consent_object"
  CHECK (consent IS NULL OR jsonb_typeof(consent) = 'object');
