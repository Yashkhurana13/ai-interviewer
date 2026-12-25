import type { Prisma } from "@/generated/prisma/client";

// The interviews module changes a session only through these, inside its own transaction.
// The row lock lets one start or stop happen at a time.
export async function lockInterviewSession(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM candidates."InterviewSession"
    WHERE id=${sessionId}::uuid AND "organisationId"=${organisationId}::uuid FOR UPDATE`;
  return tx.interviewSession.findFirst({ where: { id: sessionId, organisationId, deletedAtUtc: null },
    select: { status: true, startedAtUtc: true, endedAtUtc: true, resumeText: true, consent: true, scheduledStartUtc: true, scheduledEndUtc: true,
      rubricVersionId: true, candidate: { select: { name: true, roleId: true } } } });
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

// The end the interviewer reported, or Failed from the watchdog. An end the candidate recorded first
// stays; a transcript that arrives after the watchdog gave up replaces Failed.
export async function markInterviewEnded(organisationId: string, sessionId: string, status: string, at: Date, tx: Prisma.TransactionClient) {
  await tx.interviewSession.updateMany({ where: { id: sessionId, organisationId, deletedAtUtc: null,
    status: { in: status === "Failed" ? ["In progress"] : ["In progress", "Failed"] } }, data: { status, endedAtUtc: at } });
}

// A candidate who never joined before their booked end or, without a booking, before the invitation ran out.
export async function markMissedSessions(tx: Prisma.TransactionClient) {
  const now = new Date();
  await tx.interviewSession.updateMany({ where: { status: "Not started", deletedAtUtc: null, OR: [{ scheduledEndUtc: { lte: now } }, { scheduledEndUtc: null, invitation: { expiresAtUtc: { lte: now } } }] },
    data: { status: "Missed", endedAtUtc: now } });
}

// What scoring needs to find the rubric this interview was pinned to.
export async function scoringSession(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  const session = await tx.interviewSession.findFirst({ where: { id: sessionId, organisationId, deletedAtUtc: null },
    select: { rubricVersionId: true, candidate: { select: { roleId: true } } } });
  return session && { rubricVersionId: session.rubricVersionId, roleId: session.candidate.roleId };
}
