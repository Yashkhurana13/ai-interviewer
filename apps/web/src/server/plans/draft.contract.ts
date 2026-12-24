import { z } from "zod";

const minutes = z.number().int().positive().max(45);
const anchor = z.string().trim().min(1, "Enter a rubric description.").max(800);

const competency = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(300),
  area: z.enum(["technical", "projects", "communication"]),
  weight: z.number().int().min(1).max(100),
  anchors: z.strictObject({ "1": anchor, "3": anchor, "5": anchor }),
});

export const draftPlanSchema = z.strictObject({
  competencies: z.array(competency).min(3).max(12),
  sectionMinutes: z.strictObject({
    intro: minutes,
    technical: minutes,
    projects: minutes,
    close: minutes,
  }),
  topicAreas: z.array(z.string().trim().min(1).max(120)).min(1).max(12),
});

export type DraftPlan = z.infer<typeof draftPlanSchema>;

export function validatedPlanSchema(durationSeconds: number) {
  return draftPlanSchema.superRefine((draft, context) => {
    const weights = draft.competencies.reduce((total, item) => total + item.weight, 0);
    const names = new Set(draft.competencies.map(item => item.name.toLowerCase()));
    const areas = new Set(draft.competencies.map(item => item.area));
    const duration = Object.values(draft.sectionMinutes).reduce((total, minutes) => total + minutes, 0);
    if (weights !== 100) context.addIssue({ code: "custom", path: ["competencies"], message: "Weights must add up to 100%." });
    if (names.size !== draft.competencies.length) context.addIssue({ code: "custom", path: ["competencies"], message: "Give each competency a different name." });
    if (areas.size !== 3) context.addIssue({ code: "custom", path: ["competencies"], message: "Include technical, projects and communication competencies." });
    if (duration * 60 !== durationSeconds) context.addIssue({ code: "custom", path: ["sectionMinutes"], message: `Section times must add up to ${durationSeconds / 60} minutes.` });
  });
}

export function parseDraftPlan(input: unknown, durationSeconds: number): DraftPlan {
  return validatedPlanSchema(durationSeconds).parse(input);
}

export const planWriteSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), version: z.number().int().positive(), plan: draftPlanSchema }),
  z.strictObject({ action: z.literal("approve"), version: z.number().int().positive() }),
]);
