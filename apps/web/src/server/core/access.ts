import { z } from "zod";
import { database } from "./database";
import { configuration } from "./config";

const googleIdentity = z.object({ sub: z.string().min(1).max(200), email: z.email().max(254).toLowerCase(), email_verified: z.literal(true) });

export async function currentMembership(accountId: unknown) {
  const parsed = z.uuid().safeParse(accountId);
  if (!parsed.success) return null;
  return database().accountOrganisation.findFirst({ where: {
    accountId: parsed.data, organisationId: configuration().ORGANISATION_ID, deletedAtUtc: null,
    account: { deletedAtUtc: null }, organisation: { deletedAtUtc: null },
  }, select: { role: true, organisation: { select: { id: true, name: true } },
    account: { select: { id: true, email: true } } } });
}

export async function admitGoogleIdentity(profile: unknown) {
  const parsed = googleIdentity.safeParse(profile);
  if (!parsed.success) return null;
  const { email, sub } = parsed.data;
  const account = await database().account.findUnique({ where: { email }, select: { id: true, googleSubject: true } });
  if (!account || !(await currentMembership(account.id))) return null;
  // Bind the seeded email once to Google's stable subject; later email reassignment grants no access.
  const bound = await database().account.updateMany({ where: { id: account.id, deletedAtUtc: null,
    OR: [{ googleSubject: null }, { googleSubject: sub }] },
    data: { googleSubject: sub, modifiedByAccountId: account.id } });
  return bound.count === 1 ? account.id : null;
}
