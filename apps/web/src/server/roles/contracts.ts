import { z } from "zod";

export const roleInput = z.strictObject({
  title: z.string().trim().min(1, "Enter a title.").max(200, "Use 200 characters or fewer."),
  seniority: z.enum(["SDE 1", "SDE 2", "SDE 3"]),
  location: z.string().trim().max(200, "Use 200 characters or fewer.").optional(),
  durationSeconds: z.union([z.literal(900), z.literal(2700)]),
  jobDescription: z.string().trim().min(1, "Paste a job description.").max(10000, "Use 10,000 characters or fewer."),
});
export const roleQuery = z.strictObject({
  id: z.uuid().optional(), q: z.string().trim().max(200).default(""),
  status: z.enum(["all", "draft", "open", "closed"]).default("all"),
  cursorId: z.uuid().optional(), cursorTime: z.iso.datetime({ offset: true }).optional(),
  direction: z.enum(["next", "previous"]).default("next"),
}).refine(value => Boolean(value.cursorId) === Boolean(value.cursorTime), "Use both cursor fields.");
export type RoleInput = z.infer<typeof roleInput>;
export type RoleQuery = z.infer<typeof roleQuery>;
