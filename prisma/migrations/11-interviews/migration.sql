CREATE SCHEMA IF NOT EXISTS interviews;
CREATE TABLE interviews."Interview" (
 id uuid PRIMARY KEY DEFAULT uuidv7(), "organisationId" uuid NOT NULL REFERENCES core."Organisation"(id) ON DELETE RESTRICT,
 "sessionId" uuid NOT NULL, "roomName" text NOT NULL, "endAtUtc" timestamptz(3) NOT NULL,
 "agentTokenHash" text NOT NULL, versions jsonb NOT NULL CONSTRAINT "Interview_versions_object" CHECK (jsonb_typeof(versions)='object'),
 "createdAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "updatedAtUtc" timestamptz(3) NOT NULL DEFAULT now(), "deletedAtUtc" timestamptz(3),
 CONSTRAINT "Interview_session_key" UNIQUE ("organisationId", "sessionId"),
 CONSTRAINT "Interview_roomName_length" CHECK (char_length("roomName") BETWEEN 1 AND 200),
 CONSTRAINT "Interview_agentTokenHash_length" CHECK (char_length("agentTokenHash") = 64)
);
CREATE INDEX "idx_Interview_organisationId_fk" ON interviews."Interview" ("organisationId");
CREATE INDEX "idx_Interview_sessionId_fk" ON interviews."Interview" ("sessionId");
CREATE INDEX "idx_Interview_list" ON interviews."Interview" ("organisationId", "updatedAtUtc" DESC, id DESC) WHERE "deletedAtUtc" IS NULL;
CREATE TRIGGER "Interview_set_updated_at" BEFORE UPDATE ON interviews."Interview" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
