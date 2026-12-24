import { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import { currentDisclosure } from "@/server/providers/disclosures";
import { requireCandidateAccess } from "./candidate-access.service";

export function hasCurrentConsent(consent: Prisma.JsonValue | null) {
  if (!consent || typeof consent !== "object" || Array.isArray(consent)) return false;
  return consent.version === currentDisclosure().version && consent.recording === true && consent.processing === true;
}

// Resume processing, device capture, room admission and recording must call this
// gate with the browser's credentials before any side effect (T7, T8, T11, T12).
export async function requireCapturePermission(token: string, browserSecret?: string, sessionId?: string) {
  const access = await requireCandidateAccess(token, browserSecret, sessionId);
  if (!hasCurrentConsent(access.session.consent)) throw new AccessError("ACCESS_DENIED", "Review and accept the current consent notice before continuing.", 403);
  return access;
}

export async function recordConsent(token: string, browserSecret: string | undefined, sessionId: string, version: string) {
  const { session } = await requireCandidateAccess(token, browserSecret, sessionId);
  const disclosure = currentDisclosure();
  if (version !== disclosure.version) throw new AccessError("ACCESS_DENIED", "The provider notice has changed. Reload this page, read it and tick both boxes again.", 409);
  const consent = { version, disclosure, recording: true, processing: true, acceptedAtUtc: new Date().toISOString() };
  // Repeating a successful submission preserves the time of the actual acceptance.
  if (!hasCurrentConsent(session.consent)) await database().interviewSession.update({ where: { id: session.id, organisationId: session.organisationId, deletedAtUtc: null }, data: { consent } });
  return { captureAllowed: true };
}

// `alongside` commits with the refusal, for work that must not be lost once consent is gone.
export async function refuseConsent(token: string, browserSecret: string | undefined, sessionId: string,
  alongside?: (tx: Prisma.TransactionClient, session: { organisationId: string; id: string }) => Promise<void>) {
  const { session } = await requireCandidateAccess(token, browserSecret, sessionId);
  await database().$transaction(async tx => {
    await tx.interviewSession.update({ where: { id: session.id, organisationId: session.organisationId, deletedAtUtc: null }, data: { consent: Prisma.DbNull } });
    await alongside?.(tx, session);
  });
  return { captureAllowed: false };
}
