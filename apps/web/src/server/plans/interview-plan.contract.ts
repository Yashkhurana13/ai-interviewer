import { z } from 'zod';
import type { DraftPlan } from './draft.contract';
const text = z.string().trim().min(1).max(2000);
export const interviewPlanSchema = z.strictObject({
  topics: z.array(z.strictObject({ id: text, reason: text,
    budgetSeconds: z.number().int().positive(), openingQuestion: text,
    probes: z.array(text).max(10), mustCover: z.boolean(),
    // The rubric competencies this topic tests, by name. Scoring counts a competency as reached only
    // when a topic that names it was asked.
    competencies: z.array(text).min(1).max(12),
  })).min(1).max(20),
  reserveBank: z.array(z.strictObject({ id: text, kind: z.enum(['technical', 'behavioural']),
    question: text, easierVariant: text,
  })).min(8).max(10),
});
export function parseInterviewPlan(input: unknown, durationSeconds: number, rubric: DraftPlan) {
  const plan = interviewPlanSchema.parse(input);
  const available = durationSeconds - (rubric.sectionMinutes.intro + rubric.sectionMinutes.close) * 60;
  if (plan.topics.reduce((sum, t) => sum + t.budgetSeconds, 0) > available)
    throw new Error('The plan exceeds the interview budget.');
  // The approved rubric names the required areas; the model cannot remove one.
  if (rubric.topicAreas.some(area => !plan.topics.some(t => t.id === area && t.mustCover)))
    throw new Error('The plan omits a required topic.');
  const tested = new Set(plan.topics.flatMap(t => t.competencies));
  if ([...tested].some(name => !rubric.competencies.some(item => item.name === name)) || rubric.competencies.some(item => !tested.has(item.name)))
    throw new Error('Every rubric competency must be tested by a topic, and topics may name only rubric competencies.');
  if (new Set([...plan.topics, ...plan.reserveBank].map(t => t.id)).size !== plan.topics.length + plan.reserveBank.length ||
      new Set(plan.reserveBank.map(t => t.kind)).size !== 2)
    throw new Error('The plan needs unique topics and both reserve question kinds.');
  return plan;
}
