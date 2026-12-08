import { z } from "zod";
import { database } from "./database";
import { configuration } from "./config";

export async function currentMembership(accountId: unknown) {
  const parsed = z.uuid().safeParse(accountId);
  if (!parsed.success) return null;
  return database().accountOrganisation.findFirst({ where: {
    accountId: parsed.data, organisationId: configuration().ORGANISATION_ID, deletedAtUtc: null,
    account: { deletedAtUtc: null }, organisation: { deletedAtUtc: null },
  }, select: { role: true, organisation: { select: { id: true, name: true } },
    account: { select: { id: true, email: true } } } });
}
