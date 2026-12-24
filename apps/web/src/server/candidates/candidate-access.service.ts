import { createHash, timingSafeEqual } from "node:crypto";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { readInvitedRole } from "@/server/roles/service";
import { invitationToken } from "./candidate.contract";

const unavailable = () => new AccessError("ACCESS_DENIED", "This invite link is unavailable. Ask the person who invited you for a new link.", 403);
function matches(secret: string | undefined, stored: string) {
  return !!secret && /^[a-f0-9]{64}$/.test(secret) && timingSafeEqual(Buffer.from(createHash("sha256").update(secret).digest("hex")), Buffer.from(stored));
}

// Reading an unused link shows its notice without consuming it or opening devices.
export async function readCandidateInvitation(token: string, browserSecret?: string) {
  if (!invitationToken.safeParse(token).success) throw unavailable();
  const [id, secret] = token.split(".");
  const invite = await database().invitation.findFirst({ where: { id, deletedAtUtc: null }, include: { candidate: true, session: true, organisation: true } });
  if (!invite || !matches(secret, invite.secretHash) || invite.revokedAtUtc || invite.expiresAtUtc <= new Date()
      || invite.candidate.deletedAtUtc || invite.organisation.deletedAtUtc
      || invite.candidate.organisationId !== invite.organisationId) throw unavailable();
  if (invite.usedAtUtc && (!invite.session || invite.session.deletedAtUtc || !matches(browserSecret, invite.session.browserSecretHash))) throw unavailable();
  const role = await readInvitedRole(invite.organisationId, invite.candidate.roleId);
  if (!role) throw unavailable();
  return { invite, role };
}

export async function requireCandidateAccess(token: string, browserSecret?: string, sessionId?: string) {
  const access = await readCandidateInvitation(token, browserSecret);
  const session = access.invite.session;
  if (!access.invite.usedAtUtc || !session || session.organisationId !== access.invite.organisationId
      || session.candidateId !== access.invite.candidateId || session.deletedAtUtc
      || (sessionId !== undefined && sessionId !== session.id) || !matches(browserSecret, session.browserSecretHash)) throw unavailable();
  return { ...access, session };
}

// The closing screen outlives the invitation: the browser that took the interview may read it and
// send its answers for as long as the interview's data is kept, but can no longer join anything.
export async function requireClosingAccess(token: string, browserSecret?: string, sessionId?: string) {
  if (!invitationToken.safeParse(token).success) throw unavailable();
  const [id, secret] = token.split(".");
  const invite = await database().invitation.findFirst({ where: { id, deletedAtUtc: null }, include: { candidate: true, session: true, organisation: true } });
  const session = invite?.session;
  if (!invite || !matches(secret, invite.secretHash) || invite.revokedAtUtc || invite.candidate.deletedAtUtc || invite.organisation.deletedAtUtc
      || invite.candidate.organisationId !== invite.organisationId || !invite.usedAtUtc || !session || session.deletedAtUtc
      || session.organisationId !== invite.organisationId || session.candidateId !== invite.candidateId
      || (sessionId !== undefined && sessionId !== session.id) || !matches(browserSecret, session.browserSecretHash)) throw unavailable();
  return { invite, session };
}
