import type { Prisma } from "@/generated/prisma/client";

// The room of a started interview, for modules that act on LiveKit's reports about it.
export function interviewForRoom(roomName: string, tx: Prisma.TransactionClient) {
  return tx.interview.findFirst({ where: { roomName, deletedAtUtc: null }, select: { organisationId: true, sessionId: true, roomName: true } });
}

export function interviewForSession(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  return tx.interview.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } },
    select: { organisationId: true, sessionId: true, roomName: true } });
}
