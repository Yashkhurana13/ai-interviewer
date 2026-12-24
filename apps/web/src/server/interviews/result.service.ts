import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";

const line = z.object({ seq: z.number(), speaker: z.enum(["ai", "candidate"]), text: z.string(), startAt: z.string(), endAt: z.string(),
  kind: z.string(), topicId: z.string().nullable() });
const topic = z.object({ id: z.string(), status: z.enum(["done", "skipped", "partial"]) });

// The saved end of one interview, for the modules that read it: how it ended, the heard words and
// which topics were reached. Null when there is none, or it has been deleted.
export async function readInterviewResult(organisationId: string, sessionId: string, tx: Prisma.TransactionClient) {
  const saved = await tx.interviewResult.findUnique({ where: { organisationId_sessionId: { organisationId, sessionId } } });
  return saved && { endStatus: saved.endStatus, startedAtUtc: saved.startedAtUtc, endedAtUtc: saved.endedAtUtc, transcript: z.array(line).parse(saved.transcript), topics: z.array(topic).parse(saved.topics) };
}
