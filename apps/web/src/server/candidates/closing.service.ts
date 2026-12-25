import { createHash, randomBytes } from "node:crypto";
import type { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import { retentionDays } from "@/server/jobs/config";
import { deletePrivateResume } from "@/server/providers/storage.provider";
import { missedBooking } from "@/server/scheduling/wait";
import type { closingInput } from "./candidate.contract";
import { requireCandidateAccess } from "./candidate-access.service";

// What the closing screen shows. `bookedEnd` is the interview's fixed end time, if it started:
// once that has passed the interview is over for the candidate, whether or not the interviewer has reported.
export async function readClosing(token: string, browserSecret: string | undefined,
    bookedEnd: (organisationId: string, sessionId: string) => Promise<Date | null>) {
  const { invite, session } = await requireCandidateAccess(token, browserSecret);
  const { organisationId, id: sessionId } = session;
  const feedback = await database().closingFeedback.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  const booked = session.scheduledEndUtc ?? await bookedEnd(organisationId, sessionId), started = session.startedAtUtc;
  const ended = session.endedAtUtc ?? (!["Not started", "In progress"].includes(session.status) ? session.updatedAtUtc
    : booked && booked <= new Date() ? booked : null);
  return {
    sessionId, firstName: invite.candidate.name.trim().split(/\s+/)[0], ended: !!ended, completed: session.status === "Completed", missed: missedBooking(session),
    seconds: ended && started ? Math.max(0, Math.round((ended.getTime() - started.getTime()) / 1000)) : null,
    deleteAfter: new Date((ended ?? new Date()).getTime() + retentionDays() * 86_400_000).toISOString().slice(0, 10),
    retentionDays: retentionDays(), rating: feedback?.rating ?? null, deletionRequested: !!feedback?.deletionRequestedAtUtc,
  };
}

// Both answers are optional and can be sent again. A deletion request keeps its first time.
export async function saveClosing(input: z.infer<typeof closingInput>, browserSecret: string | undefined) {
  const { session } = await requireCandidateAccess(input.token, browserSecret, input.sessionId);
  const { organisationId, id: sessionId } = session, where = { organisationId_sessionId: { organisationId, sessionId } };
  if (input.action === "rate") await database().closingFeedback.upsert({ where, create: { organisationId, sessionId, rating: input.rating }, update: { rating: input.rating } });
  else {
    await database().closingFeedback.upsert({ where, create: { organisationId, sessionId, deletionRequestedAtUtc: new Date() }, update: {} });
    await database().closingFeedback.updateMany({ where: { organisationId, sessionId, deletionRequestedAtUtc: null }, data: { deletionRequestedAtUtc: new Date() } });
  }
  return { saved: true };
}

// The deletion requests made on the closing screen that have not been carried out, oldest first.
export async function deletionRequests(organisationId: string) {
  const asked = await database().closingFeedback.findMany({ where: { organisationId, deletionRequestedAtUtc: { not: null } },
    orderBy: { deletionRequestedAtUtc: "asc" }, take: 500, select: { sessionId: true, deletionRequestedAtUtc: true } });
  const sessions = await database().interviewSession.findMany({ where: { organisationId, id: { in: asked.map(item => item.sessionId) } },
    select: { id: true, candidate: { select: { id: true, name: true, roleId: true } } } });
  return asked.flatMap(item => {
    const candidate = sessions.find(session => session.id === item.sessionId)?.candidate;
    return candidate ? [{ candidateId: candidate.id, name: candidate.name, roleId: candidate.roleId, requestedAtUtc: item.deletionRequestedAtUtc }] : [];
  });
}

// First step of a deletion. From this commit no link or browser of the candidate is accepted, and the
// interviewer's end push is refused. Returns the candidate's interviews, or null for an unknown candidate.
export async function withdrawCandidate(organisationId: string, candidateId: string, accountId: string, tx: Prisma.TransactionClient) {
  const found = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM candidates."Candidate"
    WHERE id=${candidateId}::uuid AND "organisationId"=${organisationId}::uuid FOR UPDATE`;
  if (!found.length) return null;
  const now = new Date(), gone = { deletedAtUtc: now, deletedByAccountId: accountId }, mine = { organisationId, candidateId };
  // The candidate row itself records who deleted it and when.
  await tx.candidate.updateMany({ where: { id: candidateId, organisationId, deletedAtUtc: null }, data: gone });
  await tx.invitation.updateMany({ where: { ...mine, deletedAtUtc: null }, data: { ...gone, revokedAtUtc: now } });
  await tx.interviewSession.updateMany({ where: { ...mine, deletedAtUtc: null }, data: gone });
  return candidateSessions(organisationId, candidateId, tx);
}

// A candidate's interviews, deleted ones too. The erase job locks them, so an end push that is being
// saved finishes first and is then erased with the rest.
export async function candidateSessions(organisationId: string, candidateId: string, tx: Prisma.TransactionClient, lock = false) {
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM candidates."InterviewSession"
    WHERE "candidateId"=${candidateId}::uuid AND "organisationId"=${organisationId}::uuid ORDER BY id ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`);
  return rows.map(row => row.id);
}

// The candidates of a role that have not been deleted, each with their interviews.
export async function roleCandidates(organisationId: string, roleId: string, tx: Prisma.TransactionClient) {
  const rows = await tx.candidate.findMany({ where: { organisationId, roleId, deletedAtUtc: null }, select: { id: true, sessions: { select: { id: true } } } });
  return rows.map(row => ({ id: row.id, sessionIds: row.sessions.map(session => session.id) }));
}

// The email column must hold an address. This one belongs to no one and cannot receive mail.
const noEmail = "removed@invalid";

// Last step of the erase job: the resume files, then every personal field and every way back in.
// A storage failure rolls the fields back with their file keys, so the next try still knows the files.
// keepAnonymous is role closure: the rows stay readable under a name that identifies no one.
export async function erasePerson(organisationId: string, candidateId: string, keepAnonymous: boolean, tx: Prisma.TransactionClient) {
  const mine = { organisationId, candidateId }, unusable = () => createHash("sha256").update(randomBytes(32)).digest("hex");
  const sessions = await tx.interviewSession.findMany({ where: mine, select: { id: true, resumeObjectKey: true } });
  for (const session of sessions) if (session.resumeObjectKey) await deletePrivateResume(session.resumeObjectKey);
  await tx.interviewSession.updateMany({ where: mine, data: { resumeText: null, resumeObjectKey: null, consent: Prisma.DbNull, browserSecretHash: unusable() } });
  // A call that was live when its room was closed has ended: no end push for it is accepted any more.
  await tx.interviewSession.updateMany({ where: { ...mine, status: "In progress" }, data: { status: "Stopped", endedAtUtc: new Date() } });
  await tx.invitation.updateMany({ where: mine, data: { secretHash: unusable(), revokedAtUtc: new Date() } });
  if (!keepAnonymous) await tx.closingFeedback.deleteMany({ where: { organisationId, sessionId: { in: sessions.map(session => session.id) } } });
  await tx.candidate.updateMany({ where: { id: candidateId, organisationId }, data: { name: keepAnonymous ? "Anonymous candidate" : "Deleted candidate", email: noEmail } });
}
