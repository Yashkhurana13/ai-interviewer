import type { Prisma } from "@/generated/prisma/client";
import { configuration } from "@/server/core/config";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { activeReservations, currentBooking, lockForBooking, readmit, saveBooking } from "@/server/candidates/booked-session.service";
import { readCandidateInvitation } from "@/server/candidates/candidate-access.service";
import { deliveryStatus, dropInvitationLink, enqueueEmail } from "@/server/email/delivery.service";
import { bookingEmail, reminderEmail } from "@/server/email/templates";
import { endPushGraceSeconds } from "@/server/interviews/end.service";
import { enqueue } from "@/server/jobs/service";
import { readInvitedRole } from "@/server/roles/service";
import { fits, gridStarts, type SlotRules } from "./slots";

const minutes = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; };
export const reminderMinutes = 10, warmStartMinutes = 5;

export function slotRules(): SlotRules {
  const config = configuration(), [open, close] = config.SLOT_HOURS.split("-").map(minutes);
  return { stepMinutes: config.SLOT_STEP_MINUTES, bufferMinutes: config.SLOT_BUFFER_MINUTES, openMinute: open, closeMinute: close, timeZone: config.SLOT_TIME_ZONE,
    minNoticeMinutes: config.SLOT_MIN_NOTICE_MINUTES, horizonDays: config.SLOT_HORIZON_DAYS, capacity: config.MAX_CONCURRENT_INTERVIEWS };
}
const conflict = (message: string) => new AccessError("ACCESS_DENIED", message, 409);
type Booked = { scheduledStartUtc: Date | null; scheduledEndUtc: Date | null; timeZone: string | null };
const booking = (session: Booked | null) => session?.scheduledStartUtc && session.scheduledEndUtc && session.timeZone
  ? { scheduledStart: session.scheduledStartUtc.toISOString(), endAt: session.scheduledEndUtc.toISOString(), timeZone: session.timeZone } : null;

// What the candidate may know about themself. Verified by the link, and by the browser once it is fixed.
export async function candidateOverview(token: string, browserSecret: string | undefined) {
  const { invite, role } = await readCandidateInvitation(token, browserSecret), booked = booking(invite.session);
  return { name: invite.candidate.name, email: invite.candidate.email, role: role.title, durationSeconds: role.durationSeconds, linkExpiresAt: invite.expiresAtUtc.toISOString(),
    booking: booked, confirmationEmail: booked && invite.session ? await deliveryStatus(invite.organisationId, invite.session.id, "booking_confirmation") : null,
    ready: { consent: invite.session?.consent != null, resume: invite.session?.resumeObjectKey != null }, serverNow: new Date().toISOString() };
}

// The start times that are free now. `from` and `to` only narrow the booking window.
export async function freeStarts(token: string, browserSecret: string | undefined, from?: Date, to?: Date) {
  const { invite, role } = await readCandidateInvitation(token, browserSecret), rules = slotRules(), now = new Date();
  const held = await activeReservations(invite.organisationId, new Date(now.getTime() - rules.bufferMinutes * 60_000), database());
  return gridStarts(rules, role.durationSeconds, now).filter(start => (!from || start >= from) && (!to || start < to) && fits(held, start, role.durationSeconds, rules));
}

// Books one start time. All bookings of the organisation take turns, so the last free place goes to one
// request. The same request sent again gets the booking it already made.
export async function bookInterview(token: string, browserSecret: string | undefined, input: { start: Date; timeZone: string }, key: string) {
  return database().$transaction(async tx => {
    const locked = await lockForBooking(token, browserSecret, key, tx), { organisationId, candidateId, invite } = locked;
    if (invite.session) {
      if (!locked.repeated) throw conflict("Your interview is already booked. Reload this page to see the time.");
      return { booking: booking(invite.session)!, accessUntil: invite.expiresAtUtc, browserSecret: locked.held ? null : await readmit(organisationId, invite.session.id, tx) };
    }
    if (locked.bookedElsewhere) throw conflict("You already have an interview booked. Open the link in your confirmation email.");
    const role = await readInvitedRole(organisationId, invite.candidate.roleId);
    if (!role) throw new AccessError("ACCESS_DENIED", "This role is closed. Ask the person who invited you.", 403);
    await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended(${`booking:${organisationId}`}, 0))`;
    const rules = slotRules(), now = new Date(), start = input.start, end = new Date(start.getTime() + role.durationSeconds * 1000);
    if (!gridStarts(rules, role.durationSeconds, now).some(item => item.getTime() === start.getTime())) throw conflict("That time cannot be booked. Pick another time.");
    if (!fits(await activeReservations(organisationId, new Date(start.getTime() - rules.bufferMinutes * 60_000), tx), start, role.durationSeconds, rules))
      throw conflict("That time was just booked by someone else. Nothing was booked for you. Pick another time.");
    const { session, expiresAtUtc, browserSecret: admitted } = await saveBooking(locked, { start, end, timeZone: input.timeZone, key }, tx);

    // Everything that must happen for this booking is saved with it. The jobs name rows, never the link.
    const ids = { organisationId, candidateId, invitationId: invite.id, sessionId: session.id }, link = new URL(`/i/${token}`, configuration().AUTH_URL).href;
    const before = (count: number) => new Date(start.getTime() - count * 60_000), payload = { organisationId, sessionId: session.id };
    await enqueueEmail(tx, "booking_confirmation", ids, `booking_confirmation:${session.id}`, link, end);
    await enqueueEmail(tx, "reminder", ids, `reminder:${session.id}`, link, end, before(reminderMinutes));
    await enqueue({ type: "warm_start", idempotencyKey: `warm_start:${session.id}`, payload, dueAtUtc: before(warmStartMinutes) }, tx);
    await enqueue({ type: "no_show", idempotencyKey: `no_show:${session.id}`, payload, dueAtUtc: end }, tx);
    await enqueue({ type: "end_watchdog", idempotencyKey: `end_watchdog:${session.id}`, payload, dueAtUtc: new Date(end.getTime() + endPushGraceSeconds * 1000) }, tx);
    await dropInvitationLink(organisationId, invite.id, tx);
    return { booking: booking(session)!, accessUntil: expiresAtUtc, browserSecret: admitted };
  }, { timeout: 20_000, maxWait: 10_000 });
}

type EmailFacts = { organisationId: string; sessionId: string | null; link: string };
// The confirmation, or null when the booking no longer stands. Then nothing is sent.
export async function composeConfirmationEmail(facts: EmailFacts, tx: Prisma.TransactionClient) {
  const booked = facts.sessionId ? await currentBooking(facts.organisationId, facts.sessionId, tx) : null;
  const role = booked && await readInvitedRole(facts.organisationId, booked.candidate.roleId);
  return booked && role ? bookingEmail(booked.candidate, booked, facts.link) : null;
}

// The reminder. Once the interview has started it would only be confusing, so it is not sent.
export async function composeReminderEmail(facts: EmailFacts, tx: Prisma.TransactionClient) {
  const booked = facts.sessionId ? await currentBooking(facts.organisationId, facts.sessionId, tx) : null;
  const role = booked && booked.start > new Date() && await readInvitedRole(facts.organisationId, booked.candidate.roleId);
  return booked && role ? reminderEmail(booked.candidate, role, booked, facts.link) : null;
}
