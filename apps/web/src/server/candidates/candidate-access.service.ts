import { createHash, timingSafeEqual } from "node:crypto";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { readInvitedRole } from "@/server/roles/service";
import { invitationToken } from "./candidate.contract";

const unavailable = () => new AccessError("ACCESS_DENIED", "This invite link is unavailable. Ask the person who invited you for a new link.", 403);
function matches(secret: string | undefined, stored: string) {
  return !!secret && /^[a-f0-9]{64}$/.test(secret) && timingSafeEqual(Buffer.from(createHash("sha256").update(secret).digest("hex")), Buffer.from(stored));
}

// A booked interview stays open to whoever holds its link until the candidate agrees to the recording
// terms: people book on a phone and come back on a computer. Consent then fixes the browser.
export const movable = (session: { scheduledStartUtc: Date | null; consent: unknown }) => session.scheduledStartUtc !== null && session.consent === null;

// Why a link was refused, told only to someone who holds its secret. Everyone else gets "unrecognised".
export async function linkProblem(token: string): Promise<{ kind: "unrecognised" | "unavailable" } | { kind: "expired"; atUtc: Date; organisation: string }> {
  if (!invitationToken.safeParse(token).success) return { kind: "unrecognised" };
  const [id, secret] = token.split(".");
  const invite = await database().invitation.findFirst({ where: { id }, include: { candidate: { select: { deletedAtUtc: true } }, organisation: { select: { name: true } } } });
  if (!invite || !matches(secret, invite.secretHash)) return { kind: "unrecognised" };
  const lapsed = !invite.usedAtUtc && !invite.revokedAtUtc && !invite.deletedAtUtc && !invite.candidate.deletedAtUtc && invite.expiresAtUtc <= new Date();
  return lapsed ? { kind: "expired", atUtc: invite.expiresAtUtc, organisation: invite.organisation.name } : { kind: "unavailable" };
}

// Reading an unused link shows its notice without consuming it or opening devices.
export async function readCandidateInvitation(token: string, browserSecret?: string) {
  if (!invitationToken.safeParse(token).success) throw unavailable();
  const [id, secret] = token.split(".");
  const invite = await database().invitation.findFirst({ where: { id, deletedAtUtc: null }, include: { candidate: true, session: true, organisation: true } });
  if (!invite || !matches(secret, invite.secretHash) || invite.revokedAtUtc || invite.expiresAtUtc <= new Date()
      || invite.candidate.deletedAtUtc || invite.organisation.deletedAtUtc
      || invite.candidate.organisationId !== invite.organisationId) throw unavailable();
  const held = matches(browserSecret, invite.session?.browserSecretHash ?? "");
  if (invite.usedAtUtc && (!invite.session || invite.session.deletedAtUtc || !(held || movable(invite.session)))) throw unavailable();
  const role = await readInvitedRole(invite.organisationId, invite.candidate.roleId);
  if (!role) throw unavailable();
  // A booked interview keeps its length, also when the role's length changes later.
  const { scheduledStartUtc: start, scheduledEndUtc: end } = invite.session ?? {};
  const durationSeconds = start && end ? (end.getTime() - start.getTime()) / 1000 : role.durationSeconds;
  // `held`: this browser is the one admitted to the session.
  return { invite, role: { ...role, durationSeconds }, held };
}

export async function requireCandidateAccess(token: string, browserSecret?: string, sessionId?: string) {
  const access = await readCandidateInvitation(token, browserSecret);
  const session = access.invite.session;
  if (!access.invite.usedAtUtc || !session || session.organisationId !== access.invite.organisationId
      || session.candidateId !== access.invite.candidateId || session.deletedAtUtc
      || (sessionId !== undefined && sessionId !== session.id) || !matches(browserSecret, session.browserSecretHash)) throw unavailable();
  return { ...access, session };
}
