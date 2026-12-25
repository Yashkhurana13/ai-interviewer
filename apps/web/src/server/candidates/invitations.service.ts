import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { database } from "@/server/core/database";
import { configuration } from "@/server/core/config";
import { AccessError } from "@/server/core/errors";
import type { requirePrincipal } from "@/server/core/principal";
import type { readRole } from "@/server/roles/service";
import { latestPlan } from "@/server/plans/draft.service";
import type { Prisma } from "@/generated/prisma/client";
import { deliveryForRetryKey, enqueueEmail } from "@/server/email/delivery.service";
import { invitationEmail } from "@/server/email/templates";
import { readInvitedRole } from "@/server/roles/service";
import { movable } from "./candidate-access.service";
import { invitationToken, type CandidateInput } from "./candidate.contract";

type Principal = Awaited<ReturnType<typeof requirePrincipal>>;
type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const matches = (secret: string, stored: string) => timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(stored));
const lifetime = 7 * 86400000;
export const admissionCookie = (invitationId: string) => `screenly.candidate.${invitationId}`;
const unavailable = () => new AccessError("ACCESS_DENIED", "This invite link is unavailable. Ask the person who invited you for a new link.", 403);

// A new candidate is emailed their link: `retryKey` names the request, and a repeat of it returns the
// first result without a second candidate or email. A candidate's id asks for a new link to copy, as before.
export async function issueInvitation(principal: Principal, role: Role, person: CandidateInput | string, retryKey = "") {
  return database().$transaction(async tx => {
    // Share the plan editor's lock so issuing a link pins the approved version.
    const scope = `draft-rubric:${role.organisationId}:${role.id}`;
    await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
    const earlier = typeof person === "string" ? null : await deliveryForRetryKey(role.organisationId, retryKey, tx);
    // A key names one request. Used again for someone else, it must not pass as that person's creation.
    if (earlier && typeof person !== "string" && !await tx.candidate.findFirst({ where: { id: earlier.candidateId, organisationId: role.organisationId, roleId: role.id, email: person.email }, select: { id: true } }))
      throw new AccessError("ACCESS_DENIED", "This retry key was already used for another candidate. Reload the page and try again.", 409);
    if (earlier) return { candidateId: earlier.candidateId, expiresAtUtc: earlier.linkExpiresAtUtc.toISOString(), emailStatus: earlier.deliveryStatus };
    const plan = await latestPlan(role, tx);
    if (!plan?.approved || role.status === "closed") throw new AccessError("ACCESS_DENIED", "Approve the latest interview plan before creating an invite link.", 409);
    const audit = { organisationId: role.organisationId, createdByAccountId: principal.id, modifiedByAccountId: principal.id };
    const candidate = typeof person === "string"
      ? await tx.candidate.findFirst({ where: { id: person, organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null } })
      : await tx.candidate.create({ data: { ...person, ...audit, roleId: role.id } });
    if (!candidate) throw new AccessError("ACCESS_DENIED", "This candidate is unavailable. Reload the candidate list.", 404);
    await tx.$queryRaw`SELECT id FROM candidates."Candidate" WHERE id=${candidate.id}::uuid AND "organisationId"=${role.organisationId}::uuid FOR UPDATE`;
    const now = new Date();
    await tx.invitation.updateMany({ where: { organisationId: role.organisationId, candidateId: candidate.id, usedAtUtc: null, revokedAtUtc: null, deletedAtUtc: null },
      data: { revokedAtUtc: now, modifiedByAccountId: principal.id } });
    const secret = randomBytes(32).toString("hex"), expiresAtUtc = new Date(now.getTime() + lifetime);
    const invitation = await tx.invitation.create({ data: { ...audit, candidateId: candidate.id, rubricVersionId: plan.id, secretHash: hash(secret), createdAtUtc: now, expiresAtUtc, bookingRequired: true } });
    await tx.candidate.update({ where: { id: candidate.id, organisationId: role.organisationId }, data: { modifiedByAccountId: principal.id, updatedAtUtc: now } });
    await tx.candidateHistory.create({ data: { ...audit, candidateId: candidate.id, action: typeof person === "string" ? "link-created" : "created", snapshot: { invitationId: invitation.id, rubricVersionId: plan.id } } });
    const url = new URL(`/i/${invitation.id}.${secret}`, configuration().AUTH_URL).href;
    if (typeof person === "string") return { candidateId: candidate.id, url, expiresAtUtc: expiresAtUtc.toISOString() };
    // The link leaves only by email. It is not returned, listed or logged.
    await enqueueEmail(tx, "invite", { organisationId: role.organisationId, candidateId: candidate.id, invitationId: invitation.id }, retryKey, url, expiresAtUtc);
    return { candidateId: candidate.id, expiresAtUtc: expiresAtUtc.toISOString(), emailStatus: "queued" };
  });
}

// Fresh admission consumes a link once. Only the admitted browser can revisit that attempt.
// Consent and starting the interview are separate operations owned by the candidate flow.
export async function admitInvitation(token: string, expected: { roleId: string; candidateId: string }, browserSecret?: string) {
  if (!invitationToken.safeParse(token).success) throw unavailable();
  const [id, secret] = token.split(".");
  return database().$transaction(async tx => {
    const invitation = await tx.invitation.findFirst({ where: { id, candidateId: expected.candidateId, deletedAtUtc: null },
      include: { candidate: true } });
    if (!invitation || !matches(secret, invitation.secretHash) || invitation.candidate.roleId !== expected.roleId || invitation.candidate.deletedAtUtc) throw unavailable();
    const scope = { organisationId: invitation.organisationId, candidateId: invitation.candidateId };
    await tx.$queryRaw`SELECT id FROM candidates."Candidate" WHERE id=${scope.candidateId}::uuid AND "organisationId"=${scope.organisationId}::uuid FOR UPDATE`;
    const current = await tx.invitation.findFirst({ where: { ...scope, id, deletedAtUtc: null } });
    if (!current || current.revokedAtUtc || current.expiresAtUtc <= new Date()) throw unavailable();
    if (current.usedAtUtc) {
      const session = await tx.interviewSession.findFirst({ where: { ...scope, invitationId: id, deletedAtUtc: null } });
      if (!session) throw unavailable();
      if (browserSecret?.length === 64 && matches(browserSecret, session.browserSecretHash)) return { sessionId: session.id, expiresAtUtc: current.expiresAtUtc, browserSecret: null };
      // Booked in another browser and not agreed to yet: the interview moves to this one.
      if (!movable(session)) throw unavailable();
      const moved = randomBytes(32).toString("hex");
      await tx.interviewSession.update({ where: { id: session.id, organisationId: scope.organisationId }, data: { browserSecretHash: hash(moved) } });
      return { sessionId: session.id, expiresAtUtc: current.expiresAtUtc, browserSecret: moved };
    }
    if (current.bookingRequired) throw new AccessError("ACCESS_DENIED", "Pick a time for your interview first. Open your link again to see the free times.", 409);
    const binding = randomBytes(32).toString("hex");
    const session = await tx.interviewSession.create({ data: { ...scope, invitationId: id, rubricVersionId: current.rubricVersionId, browserSecretHash: hash(binding) } });
    await tx.invitation.update({ where: { id, organisationId: scope.organisationId }, data: { usedAtUtc: new Date() } });
    await tx.candidateHistory.create({ data: { ...scope, action: "admitted", snapshot: { invitationId: id, sessionId: session.id } } });
    return { sessionId: session.id, expiresAtUtc: current.expiresAtUtc, browserSecret: binding };
  });
}

// The invitation email for a link, or null when that link can no longer be used: replaced by a new
// link, expired, or its candidate or role gone. A delayed send must not deliver a dead link.
export async function composeInvitationEmail(facts: { organisationId: string; invitationId: string; link: string; expiresAtUtc: Date }, tx: Prisma.TransactionClient) {
  const invitation = await tx.invitation.findFirst({ where: { id: facts.invitationId, organisationId: facts.organisationId, deletedAtUtc: null, revokedAtUtc: null,
    expiresAtUtc: { gt: new Date() }, candidate: { deletedAtUtc: null } }, select: { candidate: { select: { name: true, email: true, roleId: true } } } });
  const role = invitation && await readInvitedRole(facts.organisationId, invitation.candidate.roleId);
  return role ? invitationEmail(invitation.candidate, role, facts.link, facts.expiresAtUtc) : null;
}
