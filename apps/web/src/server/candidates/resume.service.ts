import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { AccessError } from "@/server/core/errors";
import type { requirePrincipal } from "@/server/core/principal";
import { readRole } from "@/server/roles/service";
import { extractResume } from "@/server/providers/pdf.provider";
import { storePrivateResume, deletePrivateResume, privateResumeUrl } from "@/server/providers/storage.provider";
import { requireCapturePermission } from "./consent.service";

export async function saveResume(token: string, secret: string | undefined, bytes: Uint8Array) {
  const { session } = await requireCapturePermission(token, secret);
  if (session.startedAtUtc || session.endedAtUtc || session.status !== "Not started") throw new AccessError("ACCESS_DENIED", "The interview has already started. Your resume cannot be changed.", 409);
  const text = await extractResume(bytes);
  // One accepted resume per attempt. Repeated delivery must not create extra personal copies.
  if (session.resumeObjectKey) return { uploaded: true };
  const key = `resumes/${session.organisationId}/${session.id}/${randomUUID()}.pdf`;
  try {
    await storePrivateResume(key, bytes);
    await requireCapturePermission(token, secret);
    const saved = await database().interviewSession.updateMany({ where: {
      id: session.id, organisationId: session.organisationId, deletedAtUtc: null, resumeObjectKey: null,
      startedAtUtc: null, endedAtUtc: null, status: "Not started", consent: { equals: session.consent as Prisma.InputJsonValue },
      candidate: { deletedAtUtc: null }, invitation: { deletedAtUtc: null, revokedAtUtc: null, expiresAtUtc: { gt: new Date() } },
    }, data: { resumeObjectKey: key, resumeText: text } });
    if (saved.count === 1) return { uploaded: true };
    const latest = await requireCapturePermission(token, secret);
    if (!latest.session.resumeObjectKey) throw new AccessError("ACCESS_DENIED", "Your interview access changed. Reload the page before uploading again.", 409);
  } catch (error) { await deletePrivateResume(key); throw error; }
  await deletePrivateResume(key);
  return { uploaded: true };
}

export async function candidateResumeUrl(token: string, secret?: string) {
  const { session } = await requireCapturePermission(token, secret);
  return download(session.resumeObjectKey);
}
export async function recruiterResumeUrl(principal: Awaited<ReturnType<typeof requirePrincipal>>, roleId: string, candidateId: string) {
  if (!await readRole(principal, roleId)) throw unavailable();
  const session = await database().interviewSession.findFirst({ where: {
    organisationId: principal.organisation.id, candidateId, deletedAtUtc: null, resumeObjectKey: { not: null },
    candidate: { roleId, deletedAtUtc: null },
  }, orderBy: [{ createdAtUtc: "desc" }, { id: "desc" }], select: { resumeObjectKey: true } });
  return download(session?.resumeObjectKey);
}
function unavailable() { return new AccessError("ACCESS_DENIED", "This resume is unavailable. Return to the candidate list.", 404); }
async function download(key: string | null | undefined) {
  if (!key) throw unavailable();
  return { url: await privateResumeUrl(key), expiresInSeconds: 60 };
}
