import { database } from "@/server/core/database";
import type { requirePrincipal } from "@/server/core/principal";
import type { Prisma } from "@/generated/prisma/client";
import type { RoleInput, RoleQuery } from "./contracts";

type Principal = Awaited<ReturnType<typeof requirePrincipal>>;
function scope(principal: Principal): Prisma.RoleWhereInput {
  return { organisationId: principal.organisation.id, deletedAtUtc: null,
    ...(principal.role === "admin" ? {} : { assignments: { some: {
      organisationId: principal.organisation.id, accountId: principal.id, deletedAtUtc: null,
    } } }) };
}
export async function readRole(principal: Principal, id: string) {
  return database().role.findFirst({ where: { ...scope(principal), id } });
}
// Candidate callers supply identity only after verifying their invitation secret.
export async function readInvitedRole(organisationId: string, id: string) {
  return database().role.findFirst({ where: { organisationId, id, deletedAtUtc: null, status: { not: "closed" } },
    select: { title: true, durationSeconds: true } });
}
export async function listRoles(principal: Principal, query: RoleQuery) {
  const where: Prisma.RoleWhereInput = { ...scope(principal),
    ...(query.status === "all" ? {} : { status: query.status }),
    ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}) };
  const previous = query.direction === "previous";
  const comparison = previous ? "gt" : "lt";
  const pageWhere: Prisma.RoleWhereInput = query.cursorTime && query.cursorId ? {
    ...where, OR: [{ updatedAtUtc: { [comparison]: new Date(query.cursorTime) } },
      { updatedAtUtc: new Date(query.cursorTime), id: { [comparison]: query.cursorId } }],
  } : where;
  const [rows, count] = await Promise.all([
    database().role.findMany({ where: pageWhere, orderBy: [{ updatedAtUtc: previous ? "asc" : "desc" }, { id: previous ? "asc" : "desc" }], take: 26 }),
    database().role.findMany({ where, select: { id: true }, take: 10001 }),
  ]);
  const more = rows.length > 25;
  const items = rows.slice(0, 25);
  if (previous) items.reverse();
  return { items, total: count.length, hasNext: previous ? Boolean(query.cursorId) : more,
    hasPrevious: previous ? more : Boolean(query.cursorId) };
}
export async function createRole(principal: Principal, input: RoleInput) {
  const audit = { organisationId: principal.organisation.id, createdByAccountId: principal.id, modifiedByAccountId: principal.id };
  return database().$transaction(async tx => {
    const role = await tx.role.create({ data: { ...input, location: input.location || null, ...audit } });
    await tx.roleAssignment.create({ data: { ...audit, roleId: role.id, accountId: principal.id } });
    await tx.roleHistory.create({ data: { ...audit, roleId: role.id, action: "created", snapshot: { ...input, status: "draft" } } });
    return role;
  });
}

// Only authenticated internal jobs call this with identity from the admitted session.
export async function readPlanningRole(organisationId: string, id: string, tx: Prisma.TransactionClient) {
  return tx.role.findFirst({ where: { organisationId, id, deletedAtUtc: null, status: { not: 'closed' } },
    select: { jobDescription: true, durationSeconds: true } });
}

// Closing cannot be undone from the app. The role, its history and its approved plans are kept,
// and the role row records who closed it and when.
// Null when the caller cannot see the role.
export async function closeRole(principal: Principal, id: string, tx: Prisma.TransactionClient) {
  const role = await tx.role.findFirst({ where: { ...scope(principal), id } });
  if (!role || role.status === "closed") return role;
  return tx.role.update({ where: { id }, data: { status: "closed", modifiedByAccountId: principal.id } });
}
