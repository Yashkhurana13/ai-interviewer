import { database } from "@/server/core/database";
import { Prisma } from "@/generated/prisma/client";
import { deliveryStatuses } from "@/server/email/delivery.service";
import type { readRole } from "@/server/roles/service";
import type { CandidateQuery } from "./candidate.contract";

export async function listCandidates(role: NonNullable<Awaited<ReturnType<typeof readRole>>>, query: CandidateQuery) {
  const scope = { organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null };
  const previous = query.direction === "previous";
  const filter = query.view === "ended" ? Prisma.sql`latest.status IN ('Completed','Left','Dropped','Stopped','Failed','Missed')`
    : query.view === "progress" ? Prisma.sql`latest.status IN ('Not started','In progress')`
    : query.view === "attention" ? Prisma.sql`latest.status IN ('Left','Dropped','Stopped','Failed','Missed') OR (latest.status IS NULL AND invite."expiresAtUtc" <= now())`
    : Prisma.sql`true`;
  const from = Prisma.sql`FROM candidates."Candidate" c
    LEFT JOIN LATERAL (SELECT s.status FROM candidates."InterviewSession" s WHERE s."organisationId"=c."organisationId" AND s."candidateId"=c.id AND s."deletedAtUtc" IS NULL ORDER BY s."createdAtUtc" DESC,s.id DESC LIMIT 1) latest ON true
    LEFT JOIN LATERAL (SELECT i."expiresAtUtc" FROM candidates."Invitation" i WHERE i."organisationId"=c."organisationId" AND i."candidateId"=c.id AND i."deletedAtUtc" IS NULL ORDER BY i."createdAtUtc" DESC,i.id DESC LIMIT 1) invite ON true
    WHERE c."organisationId"=${role.organisationId}::uuid AND c."roleId"=${role.id}::uuid AND c."deletedAtUtc" IS NULL AND (${filter})`;
  const cursor = query.cursorTime && query.cursorId ? (previous
    ? Prisma.sql`AND (c."updatedAtUtc",c.id)>(${new Date(query.cursorTime)},${query.cursorId}::uuid)`
    : Prisma.sql`AND (c."updatedAtUtc",c.id)<(${new Date(query.cursorTime)},${query.cursorId}::uuid)`) : Prisma.empty;
  const order = previous ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const [ids, count] = await Promise.all([
    database().$queryRaw<{ id: string }[]>(Prisma.sql`SELECT c.id ${from} ${cursor} ORDER BY c."updatedAtUtc" ${order},c.id ${order} LIMIT 26`),
    database().$queryRaw<{ id: string }[]>(Prisma.sql`SELECT c.id ${from} LIMIT 10001`),
  ]);
  const rows = await database().candidate.findMany({ where: { ...scope, id: { in: ids.map(item => item.id) } },
    orderBy: [{ updatedAtUtc: previous ? "asc" : "desc" }, { id: previous ? "asc" : "desc" }],
      select: { id: true, name: true, email: true, updatedAtUtc: true,
        invitations: { where: { organisationId: role.organisationId, deletedAtUtc: null }, orderBy: [{ createdAtUtc: "desc" }, { id: "desc" }], take: 1,
          select: { id: true, expiresAtUtc: true, usedAtUtc: true, revokedAtUtc: true } },
        sessions: { where: { organisationId: role.organisationId, deletedAtUtc: null }, orderBy: [{ createdAtUtc: "desc" }, { id: "desc" }], take: 1,
          select: { id: true, status: true, startedAtUtc: true, endedAtUtc: true, scheduledStartUtc: true } },
        _count: { select: { sessions: { where: { organisationId: role.organisationId, deletedAtUtc: null } } } },
      } });
  const emails = await deliveryStatuses(role.organisationId, rows.map(row => row.id));
  const emailFor = (candidateId: string, invitationId?: string) => {
    const email = emails.get(candidateId);
    if (!email || email.invitationId !== invitationId) return null;
    return { status: email.status, reason: email.reason, atUtc: email.atUtc };
  };
  const more = rows.length > 25, items = rows.slice(0, 25).map(({ invitations, sessions, _count, ...candidate }) => ({
    ...candidate, invitation: invitations[0] ?? null, session: sessions[0] ?? null, attempts: _count.sessions,
    // The email that carried the latest link. Null when that link was copied by hand: an earlier email's
    // link is dead, so its status would mislead.
    bookingEmail: emailFor(candidate.id, invitations[0]?.id),
  }));
  if (previous) items.reverse();
  return { items, total: count.length, hasPrevious: previous ? more : Boolean(query.cursorId), hasNext: previous ? Boolean(query.cursorId) : more };
}

// One candidate of a role with every interview attempt, oldest first. Null when the role has no such candidate.
export async function candidateAttempts(role: NonNullable<Awaited<ReturnType<typeof readRole>>>, candidateId: string) {
  return database().candidate.findFirst({ where: { id: candidateId, organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null },
    select: { id: true, name: true, sessions: { where: { organisationId: role.organisationId, deletedAtUtc: null }, orderBy: [{ createdAtUtc: "asc" }, { id: "asc" }],
      select: { id: true, status: true, startedAtUtc: true, endedAtUtc: true, rubricVersionId: true, scheduledStartUtc: true, scheduledEndUtc: true, resumeUploadedAtUtc: true } } } });
}
