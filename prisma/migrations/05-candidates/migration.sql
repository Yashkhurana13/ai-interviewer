-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "candidates";

-- CreateTable
CREATE TABLE "candidates"."Candidate" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,
    "roleId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,

    CONSTRAINT "Candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidates"."Invitation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,
    "candidateId" UUID NOT NULL,
    "rubricVersionId" UUID NOT NULL,
    "secretHash" TEXT NOT NULL,
    "expiresAtUtc" TIMESTAMPTZ(3) NOT NULL,
    "revokedAtUtc" TIMESTAMPTZ(3),
    "usedAtUtc" TIMESTAMPTZ(3),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidates"."InterviewSession" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID,
    "modifiedByAccountId" UUID,
    "deletedByAccountId" UUID,
    "candidateId" UUID NOT NULL,
    "invitationId" UUID NOT NULL,
    "rubricVersionId" UUID NOT NULL,
    "browserSecretHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Not started',
    "startedAtUtc" TIMESTAMPTZ(3),
    "endedAtUtc" TIMESTAMPTZ(3),

    CONSTRAINT "InterviewSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candidates"."CandidateHistory" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID,
    "modifiedByAccountId" UUID,
    "deletedByAccountId" UUID,
    "candidateId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "CandidateHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_Candidate_organisationId_fk" ON "candidates"."Candidate"("organisationId");

-- CreateIndex
CREATE INDEX "idx_Candidate_createdByAccountId_fk" ON "candidates"."Candidate"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_Candidate_modifiedByAccountId_fk" ON "candidates"."Candidate"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Candidate_deletedByAccountId_fk" ON "candidates"."Candidate"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Candidate_list" ON "candidates"."Candidate"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_Candidate_roleId_fk" ON "candidates"."Candidate"("roleId");

-- CreateIndex
CREATE INDEX "idx_Candidate_roleId" ON "candidates"."Candidate"("organisationId", "roleId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "Candidate_organisationId_id_key" ON "candidates"."Candidate"("organisationId", "id");

-- CreateIndex
CREATE INDEX "idx_Invitation_organisationId_fk" ON "candidates"."Invitation"("organisationId");

-- CreateIndex
CREATE INDEX "idx_Invitation_createdByAccountId_fk" ON "candidates"."Invitation"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_Invitation_modifiedByAccountId_fk" ON "candidates"."Invitation"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Invitation_deletedByAccountId_fk" ON "candidates"."Invitation"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Invitation_list" ON "candidates"."Invitation"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_Invitation_candidateId_fk" ON "candidates"."Invitation"("candidateId");

-- CreateIndex
CREATE INDEX "idx_Invitation_rubricVersionId_fk" ON "candidates"."Invitation"("rubricVersionId");

-- CreateIndex
CREATE INDEX "idx_Invitation_candidateId" ON "candidates"."Invitation"("organisationId", "candidateId", "createdAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_organisationId_id_key" ON "candidates"."Invitation"("organisationId", "id");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_organisationId_fk" ON "candidates"."InterviewSession"("organisationId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_createdByAccountId_fk" ON "candidates"."InterviewSession"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_modifiedByAccountId_fk" ON "candidates"."InterviewSession"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_deletedByAccountId_fk" ON "candidates"."InterviewSession"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_list" ON "candidates"."InterviewSession"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_InterviewSession_invitationId_fk" ON "candidates"."InterviewSession"("invitationId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_candidateId_fk" ON "candidates"."InterviewSession"("candidateId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_rubricVersionId_fk" ON "candidates"."InterviewSession"("rubricVersionId");

-- CreateIndex
CREATE INDEX "idx_InterviewSession_candidateId" ON "candidates"."InterviewSession"("organisationId", "candidateId", "createdAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "InterviewSession_organisationId_invitationId_key" ON "candidates"."InterviewSession"("organisationId", "invitationId");

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_organisationId_fk" ON "candidates"."CandidateHistory"("organisationId");

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_createdByAccountId_fk" ON "candidates"."CandidateHistory"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_modifiedByAccountId_fk" ON "candidates"."CandidateHistory"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_deletedByAccountId_fk" ON "candidates"."CandidateHistory"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_list" ON "candidates"."CandidateHistory"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_CandidateHistory_candidateId_fk" ON "candidates"."CandidateHistory"("candidateId");

-- AddForeignKey
ALTER TABLE "candidates"."Candidate" ADD CONSTRAINT "Candidate_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Candidate" ADD CONSTRAINT "Candidate_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Candidate" ADD CONSTRAINT "Candidate_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Candidate" ADD CONSTRAINT "Candidate_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Invitation" ADD CONSTRAINT "Invitation_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Invitation" ADD CONSTRAINT "Invitation_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Invitation" ADD CONSTRAINT "Invitation_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Invitation" ADD CONSTRAINT "Invitation_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."Invitation" ADD CONSTRAINT "Invitation_organisationId_candidateId_fkey" FOREIGN KEY ("organisationId", "candidateId") REFERENCES "candidates"."Candidate"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_organisationId_candidateId_fkey" FOREIGN KEY ("organisationId", "candidateId") REFERENCES "candidates"."Candidate"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."InterviewSession" ADD CONSTRAINT "InterviewSession_organisationId_invitationId_fkey" FOREIGN KEY ("organisationId", "invitationId") REFERENCES "candidates"."Invitation"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."CandidateHistory" ADD CONSTRAINT "CandidateHistory_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."CandidateHistory" ADD CONSTRAINT "CandidateHistory_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."CandidateHistory" ADD CONSTRAINT "CandidateHistory_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."CandidateHistory" ADD CONSTRAINT "CandidateHistory_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidates"."CandidateHistory" ADD CONSTRAINT "CandidateHistory_organisationId_candidateId_fkey" FOREIGN KEY ("organisationId", "candidateId") REFERENCES "candidates"."Candidate"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE TRIGGER "Candidate_set_updated_at" BEFORE UPDATE ON candidates."Candidate" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TRIGGER "Invitation_set_updated_at" BEFORE UPDATE ON candidates."Invitation" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TRIGGER "InterviewSession_set_updated_at" BEFORE UPDATE ON candidates."InterviewSession" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

CREATE TRIGGER "CandidateHistory_set_updated_at" BEFORE UPDATE ON candidates."CandidateHistory" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

ALTER TABLE candidates."Candidate"
  ADD CONSTRAINT "Candidate_name_length" CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  ADD CONSTRAINT "Candidate_email_format" CHECK (char_length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$');
ALTER TABLE candidates."Invitation"
  ADD CONSTRAINT "Invitation_secretHash_format" CHECK ("secretHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE candidates."InterviewSession"
  ADD CONSTRAINT "InterviewSession_browserSecretHash_format" CHECK ("browserSecretHash" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "InterviewSession_status_allowed" CHECK (status IN ('Not started','In progress','Completed','Left','Dropped','Stopped','Failed','Missed'));
ALTER TABLE candidates."CandidateHistory"
  ADD CONSTRAINT "CandidateHistory_action_allowed" CHECK (action IN ('created','link-created','admitted')),
  ADD CONSTRAINT "CandidateHistory_snapshot_object" CHECK (jsonb_typeof(snapshot) = 'object');
