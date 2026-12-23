import { z } from "zod";
import { invitationToken } from "@/server/candidates/candidate.contract";

export const interviewInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("join"), token: invitationToken }),
  z.strictObject({ action: z.literal("leave"), token: invitationToken, sessionId: z.uuid() }),
]);

export const closeRoomJob = z.strictObject({ organisationId: z.uuid(), sessionId: z.uuid() });
