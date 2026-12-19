ALTER TABLE candidates."InterviewSession"
  ADD COLUMN "resumeObjectKey" text,
  ADD COLUMN "resumeText" text,
  ADD CONSTRAINT "InterviewSession_resume_pair" CHECK (
    ("resumeObjectKey" IS NULL AND "resumeText" IS NULL) OR
    ("resumeObjectKey" IS NOT NULL AND "resumeText" IS NOT NULL AND char_length("resumeText") > 0)
  );
-- PDF-derived text has no 10,000-character form limit: the approved limit is 10 MB of PDF bytes.
