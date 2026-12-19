import { z } from "zod";
import { invitationToken } from "./candidate.contract";

export const consentInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("open"), token: invitationToken }),
  z.strictObject({ action: z.literal("accept"), token: invitationToken, sessionId: z.uuid(), version: z.string().min(1).max(128), recording: z.literal(true), processing: z.literal(true) }),
  z.strictObject({ action: z.literal("refuse"), token: invitationToken, sessionId: z.uuid() }),
]);
export const consentQuery = z.strictObject({ token: invitationToken });
