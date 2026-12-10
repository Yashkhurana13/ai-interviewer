CREATE TABLE roles."RoleRubricVersion" (
  "id" UUID PRIMARY KEY DEFAULT uuidv7(),
  "organisationId" UUID NOT NULL,
  "roleId" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "plan" JSONB NOT NULL,
  "providerProfile" TEXT NOT NULL,
  "plannerModel" TEXT NOT NULL,
  "promptHash" TEXT NOT NULL,
  "createdAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAtUtc" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAtUtc" TIMESTAMPTZ(3),
  "createdByAccountId" UUID NOT NULL,
  "modifiedByAccountId" UUID NOT NULL,
  "deletedByAccountId" UUID,
  "approvedAtUtc" TIMESTAMPTZ(3),
  "approvedByAccountId" UUID,
  CONSTRAINT "RoleRubricVersion_organisationId_roleId_fkey" FOREIGN KEY ("organisationId", "roleId")
    REFERENCES roles."Role" ("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleRubricVersion_createdByAccountId_fkey" FOREIGN KEY ("createdByAccountId")
    REFERENCES core."Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleRubricVersion_modifiedByAccountId_fkey" FOREIGN KEY ("modifiedByAccountId")
    REFERENCES core."Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleRubricVersion_deletedByAccountId_fkey" FOREIGN KEY ("deletedByAccountId")
    REFERENCES core."Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleRubricVersion_approvedByAccountId_fkey" FOREIGN KEY ("approvedByAccountId")
    REFERENCES core."Account" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoleRubricVersion_version_positive" CHECK ("version" > 0),
  CONSTRAINT "RoleRubricVersion_payload_object" CHECK (jsonb_typeof("plan") = 'object'),
  CONSTRAINT "RoleRubricVersion_approval_pair" CHECK (("approvedAtUtc" IS NULL) = ("approvedByAccountId" IS NULL))
);
CREATE UNIQUE INDEX "RoleRubricVersion_organisationId_roleId_version_key"
  ON roles."RoleRubricVersion" ("organisationId", "roleId", "version");
CREATE INDEX "idx_Rubric_createdByAccountId_fk" ON roles."RoleRubricVersion" ("createdByAccountId");
CREATE INDEX "idx_Rubric_modifiedByAccountId_fk" ON roles."RoleRubricVersion" ("modifiedByAccountId");
CREATE INDEX "idx_Rubric_deletedByAccountId_fk" ON roles."RoleRubricVersion" ("deletedByAccountId");
CREATE INDEX "idx_Rubric_approvedByAccountId_fk" ON roles."RoleRubricVersion" ("approvedByAccountId");
CREATE TRIGGER "RoleRubricVersion_set_updated_at" BEFORE UPDATE ON roles."RoleRubricVersion"
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();
