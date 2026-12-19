import { enqueue } from "@/server/jobs/service";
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
    const saved = await database().$transaction(async tx => {
      const result = await tx.interviewSession.updateMany({ where: {
        id: session.id, organisationId: session.organisationId, deletedAtUtc: null, resumeObjectKey: null,
        startedAtUtc: null, endedAtUtc: null, status: "Not started", consent: { equals: session.consent as Prisma.InputJsonValue },
        candidate: { deletedAtUtc: null }, invitation: { deletedAtUtc: null, revokedAtUtc: null, expiresAtUtc: { gt: new Date() } },
      }, data: { resumeObjectKey: key, resumeText: text, resumeUploadedAtUtc: new Date() } });
      if (result.count === 1) await enqueue({ type: 'build_plan',
        idempotencyKey: `build_plan:${session.id}`, payload: { organisationId: session.organisationId, sessionId: session.id },
      }, tx);
      return result;
    });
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

// Internal job callers obtain identity from a claimed server-created job, never model output.
export async function planningResume(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM candidates."InterviewSession"
    WHERE id=${sessionId}::uuid AND "organisationId"=${organisationId}::uuid FOR UPDATE`;
  return tx.interviewSession.findFirst({ where: { id: sessionId, organisationId, deletedAtUtc: null,
    resumeText: { not: null }, candidate: { deletedAtUtc: null } },
    select: { id: true, rubricVersionId: true, resumeText: true, resumeUploadedAtUtc: true,
      candidate: { select: { roleId: true } } } });
}
export async function expireResumes(cutoff: Date, tx: Prisma.TransactionClient,
  erasePlan: (organisationId: string, sessionId: string) => Promise<void>) {
  const expired = await tx.interviewSession.findMany({ where: { resumeUploadedAtUtc: { lte: cutoff },
    OR: [{ resumeText: { not: null } }, { resumeObjectKey: { not: null } }] },
    select: { id: true, organisationId: true, resumeObjectKey: true } });
  for (const session of expired) {
    await tx.$queryRaw`SELECT id FROM candidates."InterviewSession"
      WHERE id=${session.id}::uuid AND "organisationId"=${session.organisationId}::uuid FOR UPDATE`;
    // Keep the key on failure: the next attempt must still know which file to delete.
    if (session.resumeObjectKey) await deletePrivateResume(session.resumeObjectKey);
    await erasePlan(session.organisationId, session.id);
    await tx.interviewSession.updateMany({ where: { id: session.id, organisationId: session.organisationId },
      data: { resumeText: null, resumeObjectKey: null } });
  }
}
