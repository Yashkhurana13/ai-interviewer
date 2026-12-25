import { z } from "zod";
import { invitationToken } from "@/server/candidates/candidate.contract";

export const interviewInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("join"), token: invitationToken }),
  z.strictObject({ action: z.literal("leave"), token: invitationToken, sessionId: z.uuid() }),
]);

export const closeRoomJob = z.strictObject({ organisationId: z.uuid(), sessionId: z.uuid() });
// The first call for the interviewer has no attempt number.
export const warmStartJob = closeRoomJob.extend({ attempt: z.int().min(1).max(4).default(1) });

// contracts/end-push.schema.json, which the interviewer validates before it sends.
const instant = z.iso.datetime({ offset: true }), words = z.array(z.string().min(1));
export const endPush = z.strictObject({
  sessionId: z.uuid(),
  endedReason: z.enum(["time_up", "candidate_ended", "abuse", "agent_error", "candidate_dropped"]),
  endStatus: z.enum(["Completed", "Left", "Dropped", "Stopped", "Failed"]),
  startedAt: instant, endedAt: instant,
  transcript: z.array(z.strictObject({ seq: z.int().min(1), speaker: z.enum(["ai", "candidate"]), text: z.string().min(1),
    startAt: instant, endAt: instant, interrupted: z.boolean(), topicId: z.string().nullable(),
    kind: z.enum(["question", "cross", "followup", "answer", "filler", "closing"]) })),
  topics: z.array(z.strictObject({ id: z.string().min(1), status: z.enum(["done", "skipped", "partial"]), crossUsed: z.int().min(0).max(3),
    summary: z.strictObject({ covered: words, claims: words, weakAnswers: words, openThreads: words }) })),
  events: z.array(z.strictObject({ at: instant, data: z.record(z.string(), z.json()),
    type: z.enum(["judge", "topic_end", "forced_topic_end", "extra_time", "disconnect", "rejoin", "warning"]) })),
  usage: z.array(z.strictObject({ role: z.enum(["talker", "judge", "frontier", "summariser", "stt", "tts"]),
    provider: z.string().min(1), units: z.number().min(0), usd: z.number().min(0) })),
});
