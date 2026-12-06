CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "core";

-- CreateTable
CREATE TABLE "core"."Organisation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID,
    "modifiedByAccountId" UUID,
    "deletedByAccountId" UUID,

    CONSTRAINT "Organisation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."Account" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "email" TEXT NOT NULL,
    "googleSubject" TEXT,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID,
    "modifiedByAccountId" UUID,
    "deletedByAccountId" UUID,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."AccountOrganisation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'recruiter',
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,

    CONSTRAINT "AccountOrganisation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_Organisation_createdByAccountId_fk" ON "core"."Organisation"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_Organisation_modifiedByAccountId_fk" ON "core"."Organisation"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Organisation_deletedByAccountId_fk" ON "core"."Organisation"("deletedByAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Account_email_key" ON "core"."Account"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Account_googleSubject_key" ON "core"."Account"("googleSubject");

-- CreateIndex
CREATE INDEX "idx_Account_createdByAccountId_fk" ON "core"."Account"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_Account_modifiedByAccountId_fk" ON "core"."Account"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Account_deletedByAccountId_fk" ON "core"."Account"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_AccountOrganisation_organisationId_fk" ON "core"."AccountOrganisation"("organisationId");

-- CreateIndex
CREATE INDEX "idx_AccountOrganisation_accountId_fk" ON "core"."AccountOrganisation"("accountId");

-- CreateIndex
CREATE INDEX "idx_AccountOrganisation_createdByAccountId_fk" ON "core"."AccountOrganisation"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_AccountOrganisation_modifiedByAccountId_fk" ON "core"."AccountOrganisation"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_AccountOrganisation_deletedByAccountId_fk" ON "core"."AccountOrganisation"("deletedByAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountOrganisation_organisationId_accountId_key" ON "core"."AccountOrganisation"("organisationId", "accountId");

-- AddForeignKey
ALTER TABLE "core"."Organisation" ADD CONSTRAINT "Organisation_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."Organisation" ADD CONSTRAINT "Organisation_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."Organisation" ADD CONSTRAINT "Organisation_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Raw constraints and shared timestamp trigger are intentionally retained alongside Prisma's schema.
ALTER TABLE "core"."Organisation" ADD CONSTRAINT "Organisation_name_length" CHECK (char_length("name") BETWEEN 1 AND 200);
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_email_format" CHECK (char_length("email") <= 254 AND "email" ~ '^[^@[:space:]]+@[^@[:space:]]+$');
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_email_lower" CHECK ("email" = lower("email"));
ALTER TABLE "core"."Account" ADD CONSTRAINT "Account_googleSubject_length" CHECK (char_length("googleSubject") BETWEEN 1 AND 200);
ALTER TABLE "core"."AccountOrganisation" ADD CONSTRAINT "AccountOrganisation_role_allowed" CHECK ("role" IN ('admin', 'recruiter'));
CREATE FUNCTION "core".set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."updatedAtUtc" = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Organisation_set_updated_at" BEFORE UPDATE ON "core"."Organisation" FOR EACH ROW EXECUTE FUNCTION "core".set_updated_at();
CREATE TRIGGER "Account_set_updated_at" BEFORE UPDATE ON "core"."Account" FOR EACH ROW EXECUTE FUNCTION "core".set_updated_at();
CREATE TRIGGER "AccountOrganisation_set_updated_at" BEFORE UPDATE ON "core"."AccountOrganisation" FOR EACH ROW EXECUTE FUNCTION "core".set_updated_at();
