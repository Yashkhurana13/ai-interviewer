import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { AccessError } from "@/server/core/errors";
import { movable } from "./candidate-access.service";
import { invitationToken } from "./candidate.contract";

type Tx = Prisma.TransactionClient;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const matches = (secret: string, stored: string) => timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(stored));
const unavailable = () => new AccessError("ACCESS_DENIED", "This invite link is unavailable. Ask the person who invited you for a new link.", 403);
// Sessions that hold a place. An interview that ended, was missed or failed gives its place back.
const reserving = { deletedAtUtc: null, status: { in: ["Not started", "In progress"] }, scheduledStartUtc: { not: null } };

// Every reservation from `from` on. Buffers and capacity are the scheduling module's rules.
export async function activeReservations(organisationId: string, from: Date, tx: Tx) {
  const rows = await tx.interviewSession.findMany({ where: { organisationId, ...reserving, scheduledEndUtc: { gt: from } }, select: { scheduledStartUtc: true, scheduledEndUtc: true } });
  return rows.map(row => ({ start: row.scheduledStartUtc!, end: row.scheduledEndUtc! }));
}

// Locks the candidate, checks their link and says what is already booked with it. `mine` tells a repeat
// of the request that booked it from someone else holding the link. Once the candidate has agreed, only
// their own browser gets through: repeating the request elsewhere must not take the interview over.
export async function lockForBooking(token: string, browserSecret: string | undefined, bookingKey: string, tx: Tx) {
  if (!invitationToken.safeParse(token).success) throw unavailable();
  const [id, secret] = token.split(".");
  const found = await tx.invitation.findFirst({ where: { id, deletedAtUtc: null }, select: { organisationId: true, candidateId: true, secretHash: true } });
  if (!found || !matches(secret, found.secretHash)) throw unavailable();
  const scope = { organisationId: found.organisationId, candidateId: found.candidateId };
  await tx.$queryRaw`SELECT id FROM candidates."Candidate" WHERE id=${scope.candidateId}::uuid AND "organisationId"=${scope.organisationId}::uuid FOR UPDATE`;
  const invite = await tx.invitation.findFirst({ where: { ...scope, id, deletedAtUtc: null, revokedAtUtc: null, expiresAtUtc: { gt: new Date() }, candidate: { deletedAtUtc: null } }, include: { candidate: true, session: true } });
  if (!invite || (invite.session && invite.session.deletedAtUtc)) throw unavailable();
  const held = !!invite.session && browserSecret?.length === 64 && matches(browserSecret, invite.session.browserSecretHash);
  const repeated = invite.session?.bookingKey === bookingKey;
  // A link made before booking existed opens the interview directly and is not booked here.
  if (!invite.bookingRequired || (invite.session && !held && !movable(invite.session))) throw unavailable();
  const other = invite.session ? null : await tx.interviewSession.findFirst({ where: { ...scope, ...reserving }, select: { id: true } });
  return { ...scope, invite, held, repeated, bookedElsewhere: other !== null };
}

// Gives this browser the access the first reply carried, for a request whose reply was lost.
export async function readmit(organisationId: string, sessionId: string, tx: Tx) {
  const browserSecret = randomBytes(32).toString("hex");
  await tx.interviewSession.update({ where: { id: sessionId, organisationId }, data: { browserSecretHash: hash(browserSecret) } });
  return browserSecret;
}

// Saves the booking: the session with its fixed time, and a link that lasts at least a day past the
// end, for the closing page and for someone who missed it.
export async function saveBooking(locked: Awaited<ReturnType<typeof lockForBooking>>, booking: { start: Date; end: Date; timeZone: string; key: string }, tx: Tx) {
  const { organisationId, candidateId, invite } = locked, scope = { organisationId, candidateId }, browserSecret = randomBytes(32).toString("hex");
  const session = await tx.interviewSession.create({ data: { ...scope, invitationId: invite.id, rubricVersionId: invite.rubricVersionId, browserSecretHash: hash(browserSecret),
    scheduledStartUtc: booking.start, scheduledEndUtc: booking.end, timeZone: booking.timeZone, bookingKey: booking.key } });
  const after = new Date(booking.end.getTime() + 86_400_000), expiresAtUtc = invite.expiresAtUtc > after ? invite.expiresAtUtc : after;
  await tx.invitation.update({ where: { id: invite.id, organisationId }, data: { usedAtUtc: new Date(), expiresAtUtc } });
  await tx.candidateHistory.create({ data: { ...scope, action: "admitted", snapshot: { invitationId: invite.id, sessionId: session.id, scheduledStartUtc: booking.start.toISOString(), timeZone: booking.timeZone } } });
  return { session, expiresAtUtc, browserSecret };
}

// The booking an email is about, or null when it no longer stands.
export async function currentBooking(organisationId: string, sessionId: string, tx: Tx) {
  const session = await tx.interviewSession.findFirst({ where: { id: sessionId, organisationId, ...reserving, scheduledEndUtc: { gt: new Date() },
    candidate: { deletedAtUtc: null }, invitation: { deletedAtUtc: null, revokedAtUtc: null } }, include: { candidate: { select: { name: true, email: true, roleId: true } } } });
  return session && { candidate: session.candidate, start: session.scheduledStartUtc!, end: session.scheduledEndUtc!, timeZone: session.timeZone! };
}
