import type { Prisma } from "@/generated/prisma/client";

// The interviews module changes a session only through these, inside its own transaction.
// The row lock lets one start or stop happen at a time.
export async function lockInterviewSession(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM candidates."InterviewSession"
    WHERE id=${sessionId}::uuid AND "organisationId"=${organisationId}::uuid FOR UPDATE`;
  return tx.interviewSession.findFirst({ where: { id: sessionId, organisationId, deletedAtUtc: null },
    select: { status: true, startedAtUtc: true, endedAtUtc: true, resumeText: true, consent: true } });
}

export async function markInterviewStarted(organisationId: string, sessionId: string, at: Date, endAt: Date, tx: Prisma.TransactionClient) {
  await tx.interviewSession.update({ where: { id: sessionId, organisationId }, data: { status: "In progress", startedAtUtc: at } });
  // The invite lasts at least until the interview ends, so a dropped candidate can come back.
  await tx.invitation.updateMany({ where: { organisationId, session: { id: sessionId }, expiresAtUtc: { lt: endAt } }, data: { expiresAtUtc: endAt } });
}

// The candidate stopped. An end status that was recorded first stays.
export async function markInterviewLeft(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  await tx.interviewSession.updateMany({ where: { id: sessionId, organisationId, deletedAtUtc: null, status: "In progress" },
    data: { status: "Left", endedAtUtc: new Date() } });
}
