import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuration } from "@/server/core/config";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { enqueue } from "@/server/jobs/service";
import { sendEmail, type Email } from "./resend";

type Tx = Prisma.TransactionClient;
type Ids = { organisationId: string; candidateId: string; invitationId: string; sessionId?: string };
const sendJob = z.strictObject({ organisationId: z.uuid(), deliveryId: z.uuid() });
// Tries per send before the row shows "Not sent" and waits for the recruiter's Retry. `attempts`
// counts every try the delivery ever had, so each one has its own job key.
const tries = 3, retryDelaySeconds = 30;

// The link is the candidate's only credential, so it is stored encrypted and only this file reads it back.
const key = () => createHash("sha256").update(configuration().EMAIL_DELIVERY_KEY).digest();
function seal(link: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(link, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString("base64")).join(".");
}
function unseal(sealed: string) {
  const [iv, tag, data] = sealed.split(".").map(part => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// A job carries identifiers only, never the link. Each step has its own key, so a repeat queues nothing new.
const queue = (tx: Tx, row: { id: string; organisationId: string; kind: string }, step: string, dueAtUtc?: Date) => enqueue({ type: `send_${row.kind}`,
  idempotencyKey: `send_${row.kind}:${row.id}:${step}`, payload: { organisationId: row.organisationId, deliveryId: row.id }, dueAtUtc }, tx);

// Queues one email in the caller's transaction, so the email exists exactly when the caller's change does.
export async function enqueueEmail(tx: Tx, kind: "invite", ids: Ids, retryKey: string, link: string, linkExpiresAtUtc: Date) {
  const row = await tx.emailDelivery.create({ data: { ...ids, kind, retryKey, linkCipher: seal(link), linkExpiresAtUtc } });
  await queue(tx, row, "first");
  return row;
}

// The delivery an earlier request with this retry key made, so a repeated request changes nothing.
export function deliveryForRetryKey(organisationId: string, retryKey: string, tx: Tx) {
  return tx.emailDelivery.findUnique({ where: { organisationId_retryKey: { organisationId, retryKey } } });
}

// The send_* jobs. `compose` belongs to the module that owns the email's subject; it returns null when
// the link can no longer be used, and then nothing is sent.
export async function sendQueuedEmail(tx: Tx, payload: unknown, compose: (facts: { organisationId: string; invitationId: string; link: string; expiresAtUtc: Date }) => Promise<Email | null>) {
  const { organisationId, deliveryId } = sendJob.parse(payload);
  await tx.$queryRaw`SELECT id FROM email."EmailDelivery" WHERE id=${deliveryId}::uuid FOR UPDATE`;
  const row = await tx.emailDelivery.findFirst({ where: { id: deliveryId, organisationId } });
  // Deleted with its candidate, already sent, or failed and waiting for Retry.
  if (!row || row.deliveryStatus !== "queued") return;
  const save = (data: Prisma.EmailDeliveryUpdateInput) => tx.emailDelivery.update({ where: { id: row.id }, data });
  const link = row.linkCipher && row.linkExpiresAtUtc > new Date() ? unseal(row.linkCipher) : null;
  const email = link && await compose({ organisationId, invitationId: row.invitationId, link, expiresAtUtc: row.linkExpiresAtUtc });
  if (!email) return void await save({ deliveryStatus: "failed", failureReason: "expired", linkCipher: null });
  // The delivery's id is its retry key at the mail service for every try. If the service took the
  // email but its reply was lost, the next try gets the first receipt back and no second email goes out.
  const result = await sendEmail(email, row.id), attempts = row.attempts + 1;
  if (result.outcome === "accepted") return void await save({ deliveryStatus: "sent", sentAtUtc: new Date(), providerReceipt: result.receipt, attempts });
  if (result.outcome === "rejected" || attempts % tries === 0) return void await save({ deliveryStatus: "failed", failureReason: result.outcome, attempts });
  await save({ attempts });
  await queue(tx, row, `try${attempts + 1}`, new Date(Date.now() + retryDelaySeconds * 1000));
}

// The recruiter's Retry. Only a failed delivery is sent again, with the same candidate and link.
export async function retryDelivery(organisationId: string, candidateId: string, retryKey: string) {
  return database().$transaction(async tx => {
    const row = await tx.emailDelivery.findFirst({ where: { organisationId, candidateId, kind: "invite" }, orderBy: [{ createdAtUtc: "desc" }, { id: "desc" }] });
    if (!row) throw new AccessError("ACCESS_DENIED", "This candidate has no booking email. Reload the candidate list.", 404);
    await tx.$queryRaw`SELECT id FROM email."EmailDelivery" WHERE id=${row.id}::uuid FOR UPDATE`;
    const current = await tx.emailDelivery.findUniqueOrThrow({ where: { id: row.id } });
    if (current.deliveryStatus !== "failed") return { emailStatus: current.deliveryStatus };
    if (!current.linkCipher || current.linkExpiresAtUtc <= new Date())
      throw new AccessError("ACCESS_DENIED", "This booking link has expired or was replaced. Create a new link for the candidate.", 409);
    await tx.emailDelivery.update({ where: { id: row.id }, data: { deliveryStatus: "queued", failureReason: null } });
    await queue(tx, current, `retry:${createHash("sha256").update(retryKey).digest("hex").slice(0, 32)}`);
    return { emailStatus: "queued" };
  });
}

// Each candidate's latest booking email, for the recruiter's list. No link and no receipt leave here.
export async function deliveryStatuses(organisationId: string, candidateIds: string[]) {
  const rows = await database().emailDelivery.findMany({ where: { organisationId, candidateId: { in: candidateIds }, kind: "invite" },
    orderBy: [{ createdAtUtc: "asc" }, { id: "asc" }], select: { candidateId: true, deliveryStatus: true, failureReason: true, sentAtUtc: true, updatedAtUtc: true } });
  return new Map(rows.map(row => [row.candidateId, { status: row.deliveryStatus as "queued" | "sent" | "failed", reason: row.failureReason, atUtc: row.sentAtUtc ?? row.updatedAtUtc }]));
}

// Retention: link material goes once its link has expired. The status and receipt stay.
export async function purgeExpiredLinks(tx: Tx) {
  await tx.emailDelivery.updateMany({ where: { linkExpiresAtUtc: { lte: new Date() }, linkCipher: { not: null } }, data: { linkCipher: null } });
}

// Deletion and role closure: the rows go, and a send job that is still queued then finds nothing to send.
export async function eraseCandidateEmails(organisationId: string, candidateId: string, tx: Tx) {
  await tx.emailDelivery.deleteMany({ where: { organisationId, candidateId } });
}
