import { z } from "zod";

const minutes = z.number().int().positive().max(45);
const anchor = z.string().trim().min(1).max(800);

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

export function parseDraftPlan(input: unknown, durationSeconds: number): DraftPlan {
  const draft = draftPlanSchema.parse(input);
  const weights = draft.competencies.reduce((total, item) => total + item.weight, 0);
  const names = new Set(draft.competencies.map(item => item.name.toLowerCase()));
  const areas = new Set(draft.competencies.map(item => item.area));
  const duration = Object.values(draft.sectionMinutes).reduce((total, minutes) => total + minutes, 0);
  if (weights !== 100 || names.size !== draft.competencies.length || areas.size !== 3 || duration * 60 !== durationSeconds) {
    throw new Error("The draft does not match the required weights, competency areas or interview length.");
  }
  return draft;
}
