-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "roles";

-- CreateTable
CREATE TABLE "roles"."Role" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,
    "title" TEXT NOT NULL,
    "jobDescription" TEXT NOT NULL,
    "seniority" TEXT NOT NULL,
    "location" TEXT,
    "durationSeconds" INTEGER NOT NULL DEFAULT 2700,
    "status" TEXT NOT NULL DEFAULT 'draft',

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles"."RoleAssignment" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,
    "roleId" UUID NOT NULL,
    "accountId" UUID NOT NULL,

    CONSTRAINT "RoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles"."RoleHistory" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "organisationId" UUID NOT NULL,
    "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAtUtc" TIMESTAMPTZ(3),
    "createdByAccountId" UUID NOT NULL,
    "modifiedByAccountId" UUID NOT NULL,
    "deletedByAccountId" UUID,
    "roleId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "RoleHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_Role_organisationId_fk" ON "roles"."Role"("organisationId");

-- CreateIndex
CREATE INDEX "idx_Role_createdByAccountId_fk" ON "roles"."Role"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_Role_modifiedByAccountId_fk" ON "roles"."Role"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Role_deletedByAccountId_fk" ON "roles"."Role"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_Role_list" ON "roles"."Role"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_Role_status" ON "roles"."Role"("organisationId", "status", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_Role_title_search" ON "roles"."Role" USING GIN ("organisationId" uuid_ops, "title" gin_trgm_ops) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "Role_organisationId_id_key" ON "roles"."Role"("organisationId", "id");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_organisationId_fk" ON "roles"."RoleAssignment"("organisationId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_createdByAccountId_fk" ON "roles"."RoleAssignment"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_modifiedByAccountId_fk" ON "roles"."RoleAssignment"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_deletedByAccountId_fk" ON "roles"."RoleAssignment"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_list" ON "roles"."RoleAssignment"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_roleId_fk" ON "roles"."RoleAssignment"("roleId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_accountId_fk" ON "roles"."RoleAssignment"("accountId");

-- CreateIndex
CREATE INDEX "idx_RoleAssignment_accountId" ON "roles"."RoleAssignment"("organisationId", "accountId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "RoleAssignment_organisationId_roleId_accountId_key" ON "roles"."RoleAssignment"("organisationId", "roleId", "accountId");

-- CreateIndex
CREATE INDEX "idx_RoleHistory_organisationId_fk" ON "roles"."RoleHistory"("organisationId");

-- CreateIndex
CREATE INDEX "idx_RoleHistory_createdByAccountId_fk" ON "roles"."RoleHistory"("createdByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleHistory_modifiedByAccountId_fk" ON "roles"."RoleHistory"("modifiedByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleHistory_deletedByAccountId_fk" ON "roles"."RoleHistory"("deletedByAccountId");

-- CreateIndex
CREATE INDEX "idx_RoleHistory_list" ON "roles"."RoleHistory"("organisationId", "updatedAtUtc" DESC, "id" DESC) WHERE ("deletedAtUtc" IS NULL);

-- CreateIndex
CREATE INDEX "idx_RoleHistory_roleId_fk" ON "roles"."RoleHistory"("roleId");

-- AddForeignKey
ALTER TABLE "roles"."Role" ADD CONSTRAINT "Role_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."Role" ADD CONSTRAINT "Role_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."Role" ADD CONSTRAINT "Role_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."Role" ADD CONSTRAINT "Role_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_organisationId_roleId_fkey" FOREIGN KEY ("organisationId", "roleId") REFERENCES "roles"."Role"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleAssignment" ADD CONSTRAINT "RoleAssignment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleHistory" ADD CONSTRAINT "RoleHistory_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "core"."Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleHistory" ADD CONSTRAINT "RoleHistory_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleHistory" ADD CONSTRAINT "RoleHistory_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleHistory" ADD CONSTRAINT "RoleHistory_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId") REFERENCES "core"."Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles"."RoleHistory" ADD CONSTRAINT "RoleHistory_organisationId_roleId_fkey" FOREIGN KEY ("organisationId", "roleId") REFERENCES "roles"."Role"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Domain constraints and raw-SQL update timestamps.
ALTER TABLE roles."Role"
  ADD CONSTRAINT "Role_title_length" CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  ADD CONSTRAINT "Role_jobDescription_length" CHECK (char_length(btrim("jobDescription")) BETWEEN 1 AND 10000),
  ADD CONSTRAINT "Role_seniority_allowed" CHECK (seniority IN ('SDE 1', 'SDE 2', 'SDE 3')),
  ADD CONSTRAINT "Role_location_length" CHECK (location IS NULL OR char_length(btrim(location)) BETWEEN 1 AND 200),
  ADD CONSTRAINT "Role_durationSeconds_allowed" CHECK ("durationSeconds" IN (900, 2700)),
  ADD CONSTRAINT "Role_status_allowed" CHECK (status IN ('draft', 'open', 'closed'));
ALTER TABLE roles."RoleHistory"
  ADD CONSTRAINT "RoleHistory_action_allowed" CHECK (action IN ('created')),
  ADD CONSTRAINT "RoleHistory_snapshot_object" CHECK (jsonb_typeof(snapshot) = 'object');
CREATE TRIGGER "Role_set_updated_at" BEFORE UPDATE ON roles."Role" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER "RoleAssignment_set_updated_at" BEFORE UPDATE ON roles."RoleAssignment" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
CREATE TRIGGER "RoleHistory_set_updated_at" BEFORE UPDATE ON roles."RoleHistory" FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
