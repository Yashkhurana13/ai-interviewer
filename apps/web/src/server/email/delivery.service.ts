import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuration } from "@/server/core/config";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { enqueue, eraseJobs } from "@/server/jobs/service";
import { emailRequest, repeatWindowHours, sendEmail, type Email } from "./resend";

type Tx = Prisma.TransactionClient;
type Kind = "invite" | "booking_confirmation" | "reminder";
type Ids = { organisationId: string; candidateId: string; invitationId: string; sessionId?: string };
const sendJob = z.strictObject({ organisationId: z.uuid(), deliveryId: z.uuid() });
// Tries per send before the row shows "Not sent" and waits for the recruiter's Retry. `attempts`
// counts every try the delivery ever had, so each one has its own job key.
const tries = 3, retryDelaySeconds = 30;

// The link is the candidate's only credential, so it is stored encrypted and only this file reads it back.
// After a try without a clear answer the exact request and its key are kept with it: the mail service
// recognises a repeat only when nothing in it has changed.
type Kept = { link: string; repeat?: { request: string; key: string } };
const key = () => createHash("sha256").update(configuration().EMAIL_DELIVERY_KEY).digest();
function seal(kept: Kept) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(kept), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString("base64")).join(".");
}
// Null when it cannot be opened, for example after EMAIL_DELIVERY_KEY was changed.
function unseal(sealed: string): Kept | null {
  try {
    const [iv, tag, data] = sealed.split(".").map(part => Buffer.from(part, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", key(), iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  } catch { return null; }
}
// The mail service may have taken this email so long ago that it no longer recognises a repeat. Sending
// it again could email the candidate twice, so an hour before that it is given up.
const unconfirmed = (row: { firstUnclearAtUtc: Date | null }) => row.firstUnclearAtUtc !== null && Date.now() - row.firstUnclearAtUtc.getTime() > (repeatWindowHours - 1) * 3_600_000;

// A job carries identifiers only, never the link. Each step has its own key, so a repeat queues nothing new.
const queue = (tx: Tx, row: { id: string; organisationId: string; kind: string }, step: string, dueAtUtc?: Date) => enqueue({ type: `send_${row.kind}`,
  idempotencyKey: `send_${row.kind}:${row.id}:${step}`, payload: { organisationId: row.organisationId, deliveryId: row.id }, dueAtUtc }, tx);

// Queues one email, now or at `dueAtUtc`, in the caller's transaction, so the email exists exactly when the caller's change does.
export async function enqueueEmail(tx: Tx, kind: Kind, ids: Ids, retryKey: string, link: string, linkExpiresAtUtc: Date, dueAtUtc?: Date) {
  const row = await tx.emailDelivery.create({ data: { ...ids, kind, retryKey, linkCipher: seal({ link }), linkExpiresAtUtc } });
  await queue(tx, row, "first", dueAtUtc);
  return row;
}

// The delivery an earlier request with this retry key made, so a repeated request changes nothing.
export function deliveryForRetryKey(organisationId: string, retryKey: string, tx: Tx) {
  return tx.emailDelivery.findUnique({ where: { organisationId_retryKey: { organisationId, retryKey } } });
}

// The send_* jobs. `compose` belongs to the module that owns the email's subject; it returns null when
// the link can no longer be used, and then nothing is sent.
export async function sendQueuedEmail(tx: Tx, payload: unknown, compose: (facts: { organisationId: string; invitationId: string; sessionId: string | null; link: string; expiresAtUtc: Date }) => Promise<Email | null>) {
  const { organisationId, deliveryId } = sendJob.parse(payload);
  await tx.$queryRaw`SELECT id FROM email."EmailDelivery" WHERE id=${deliveryId}::uuid FOR UPDATE`;
  const row = await tx.emailDelivery.findFirst({ where: { id: deliveryId, organisationId } });
  // Deleted with its candidate, already sent, or failed and waiting for Retry.
  if (!row || row.deliveryStatus !== "queued") return;
  const save = (data: Prisma.EmailDeliveryUpdateInput) => tx.emailDelivery.update({ where: { id: row.id }, data });
  const giveUp = (failureReason: string) => save({ deliveryStatus: "failed", failureReason, linkCipher: null });
  if (!row.linkCipher || row.linkExpiresAtUtc <= new Date()) return void await giveUp("expired");
  const kept = unseal(row.linkCipher);
  if (!kept) return void await giveUp("unreadable");
  if (unconfirmed(row)) return void await giveUp("unconfirmed");
  const { link } = kept, email = await compose({ organisationId, invitationId: row.invitationId, sessionId: row.sessionId, link, expiresAtUtc: row.linkExpiresAtUtc });
  if (!email) return void await giveUp("expired");
  // If the service took the email but its reply was lost, repeating the same request with the same key
  // gets the first receipt back and no second email goes out.
  const repeat = kept.repeat ?? { request: emailRequest(email), key: `${row.id}/${row.attempts}` };
  const result = await sendEmail(repeat.request, repeat.key), attempts = row.attempts + 1;
  if (result.outcome === "accepted") return void await save({ deliveryStatus: "sent", sentAtUtc: new Date(), providerReceipt: result.receipt, attempts, firstUnclearAtUtc: null,
    // A sent confirmation or reminder needs its link no more. The invitation's goes when a time is booked.
    linkCipher: row.kind === "invite" ? seal({ link }) : null });
  // A refused address was not emailed, so the next Retry starts afresh.
  if (result.outcome === "rejected") return void await save({ deliveryStatus: "failed", failureReason: "rejected", attempts, linkCipher: seal({ link }), firstUnclearAtUtc: null });
  if (result.outcome === "setup") return void await save({ deliveryStatus: "failed", failureReason: "setup", attempts });
  // Only a try without a clear answer must be repeated word for word, and within the day.
  const next = result.outcome === "busy" ? { attempts } : { attempts, linkCipher: seal({ link, repeat }), firstUnclearAtUtc: row.firstUnclearAtUtc ?? new Date() };
  if (attempts % tries === 0) return void await save({ ...next, deliveryStatus: "failed", failureReason: "unavailable" });
  await save(next);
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
    if (unconfirmed(current)) throw new AccessError("ACCESS_DENIED", "This email may have been delivered more than a day ago. Ask the candidate, or create a new link.", 409);
    // The same request sent again after its try has already run must not show "Sending now" with nothing on its way.
    const job = await queue(tx, current, `retry:${createHash("sha256").update(retryKey).digest("hex").slice(0, 32)}`);
    if (job.jobStatus !== "pending") return { emailStatus: current.deliveryStatus };
    await tx.emailDelivery.update({ where: { id: row.id }, data: { deliveryStatus: "queued", failureReason: null } });
    return { emailStatus: "queued" };
  });
}

// Each candidate's latest booking email, for the recruiter's list. No link and no receipt leave here.
export async function deliveryStatuses(organisationId: string, candidateIds: string[]) {
  const rows = await database().emailDelivery.findMany({ where: { organisationId, candidateId: { in: candidateIds }, kind: "invite" },
    orderBy: [{ createdAtUtc: "asc" }, { id: "asc" }], select: { candidateId: true, invitationId: true, deliveryStatus: true, failureReason: true, firstUnclearAtUtc: true, sentAtUtc: true, updatedAtUtc: true } });
  return new Map(rows.map(row => [row.candidateId, { invitationId: row.invitationId, status: row.deliveryStatus as "queued" | "sent" | "failed",
    reason: row.failureReason && row.failureReason !== "expired" && unconfirmed(row) ? "unconfirmed" : row.failureReason, atUtc: row.sentAtUtc ?? row.updatedAtUtc }]));
}

// One email of a session, for the candidate's own page. Null when it was never queued.
export async function deliveryStatus(organisationId: string, sessionId: string, kind: Kind) {
  const row = await database().emailDelivery.findFirst({ where: { organisationId, sessionId, kind }, select: { deliveryStatus: true } });
  return row && row.deliveryStatus as "queued" | "sent" | "failed";
}

// Once a time is booked, the booking's own emails carry the link.
export async function dropInvitationLink(organisationId: string, invitationId: string, tx: Tx) {
  await tx.emailDelivery.updateMany({ where: { organisationId, invitationId, kind: "invite" }, data: { linkCipher: null } });
}

// Retention: link material goes once its link has expired. The status and receipt stay.
export async function purgeExpiredLinks(tx: Tx) {
  await tx.emailDelivery.updateMany({ where: { linkExpiresAtUtc: { lte: new Date() }, linkCipher: { not: null } }, data: { linkCipher: null } });
}

// Deletion and role closure: sends that are still waiting are cancelled and the rows go.
export async function eraseCandidateEmails(organisationId: string, candidateId: string, tx: Tx) {
  const rows = await tx.emailDelivery.findMany({ where: { organisationId, candidateId }, select: { id: true } });
  await eraseJobs("deliveryId", rows.map(row => row.id), tx);
  await tx.emailDelivery.deleteMany({ where: { organisationId, candidateId } });
}
