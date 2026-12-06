import { database } from "../apps/web/src/server/core/database";
import { configuration } from "../apps/web/src/server/core/config";

// An explicit operator seed is the only account-creation path. Never restore removed access on startup.
try {
  await database().$transaction(async tx => {
    const account = await tx.account.upsert({ where: { email: configuration().OWNER_EMAIL }, update: {},
      create: { email: configuration().OWNER_EMAIL } });
    await tx.account.update({ where: { id: account.id }, data: {
      createdByAccountId: account.createdByAccountId ?? account.id,
      modifiedByAccountId: account.modifiedByAccountId ?? account.id,
    } });
    await tx.organisation.upsert({ where: { id: configuration().ORGANISATION_ID }, update: {}, create: {
      id: configuration().ORGANISATION_ID, name: configuration().ORGANISATION_NAME,
      createdByAccountId: account.id, modifiedByAccountId: account.id,
    } });
    await tx.accountOrganisation.upsert({ where: { organisationId_accountId: {
      organisationId: configuration().ORGANISATION_ID, accountId: account.id,
    } }, update: {}, create: { organisationId: configuration().ORGANISATION_ID, accountId: account.id,
      role: "admin", createdByAccountId: account.id, modifiedByAccountId: account.id } });
  });
  console.info("Owner seed is present. Existing access was left unchanged.");
} finally { await database().$disconnect(); }
