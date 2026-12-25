import { z } from "zod";

export const candidateInput = z.strictObject({
  name: z.string().trim().min(1, "Enter the candidate's name.").max(200, "Use 200 characters or fewer."),
  email: z.email("Enter a valid email address.").trim().toLowerCase().max(254),
});
export const candidateQuery = z.strictObject({
  view: z.enum(["all", "ended", "progress", "attention"]).default("all"),
  cursorId: z.uuid().optional(), cursorTime: z.iso.datetime().optional(),
  direction: z.enum(["next", "previous"]).default("next"),
}).refine(value => Boolean(value.cursorId) === Boolean(value.cursorTime));
export const invitationToken = z.string().regex(/^[0-9a-f-]{36}\.[a-f0-9]{64}$/).refine(value => z.uuid().safeParse(value.split(".")[0]).success);
export const admissionInput = z.strictObject({ token: invitationToken });
export const emptyInput = z.strictObject({});
export const candidatePath = z.object({ roleId: z.uuid(), candidateId: z.uuid().optional() });
export type CandidateInput = z.infer<typeof candidateInput>;
export type CandidateQuery = z.infer<typeof candidateQuery>;
export type IssuedInvitation = { candidateId: string; url: string; expiresAtUtc: string };
// Names one request, so sending it again cannot repeat its effect.
export const retryKey = z.string().regex(/^[A-Za-z0-9_-]{8,200}$/);

// The closing screen's optional answers. The form and the endpoint share the rating rule.
export const closingRating = z.object({ rating: z.int("Choose a number from 1 to 5 first.").min(1).max(5) });
export type ClosingRating = z.infer<typeof closingRating>;
export const closingInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("rate"), token: invitationToken, sessionId: z.uuid(), rating: closingRating.shape.rating }),
  z.strictObject({ action: z.literal("delete"), token: invitationToken, sessionId: z.uuid() }),
]);
