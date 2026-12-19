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
