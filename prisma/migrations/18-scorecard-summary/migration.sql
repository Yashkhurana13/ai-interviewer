-- The scorer's short summary of the answers, shown at the top of the scorecard. Null when scoring failed.
ALTER TABLE interviews."Scorecard" ADD COLUMN summary text;
