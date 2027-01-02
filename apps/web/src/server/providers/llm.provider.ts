import { z } from "zod";
import { draftPlanSchema } from "../plans/draft.contract";
import type { plannerConfig } from "./profiles";

const { $schema: _schema, ...schema } = z.toJSONSchema(draftPlanSchema, { target: "draft-7", io: "input" });
const geminiResult = z.object({ candidates: z.array(z.object({
  finishReason: z.literal("STOP"),
  content: z.object({ parts: z.array(z.object({ text: z.string() })).min(1) }),
})).min(1) });
const openaiResult = z.object({ choices: z.array(z.object({
  finish_reason: z.literal("stop"),
  message: z.object({ content: z.string() }),
})).min(1) });

const geminiError = z.object({
  error: z.object({ details: z.array(z.object({ reason: z.string().optional() })).optional() }),
});

// Gemini's serving state limit rejects nested array cardinality constraints.
// Keep the original schema for OpenAI and validate every answer in the caller.
function geminiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiSchema);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== "minItems" && key !== "maxItems")
    .map(([key, child]) => [key, geminiSchema(child)]));
  return value;
}

export class PlannerSetupError extends Error {}

async function invalidGeminiKey(response: Response) {
  const decoded = geminiError.safeParse(await response.json().catch(() => undefined));
  return decoded.success && decoded.data.error.details?.some(detail => detail.reason === "API_KEY_INVALID");
}

export async function generateRubric(
  config: ReturnType<typeof plannerConfig>,
  instruction: string,
  facts: string,
  signal = AbortSignal.timeout(30_000),
  outputSchema: object = schema,
  onUsage?: (usage: Record<string, number>) => void,
): Promise<unknown> {
  const gemini = config.provider === "gemini";
  const key = gemini ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  if (!key) throw new PlannerSetupError("Set the selected planner API key, then restart the app and reload here.");

  const origin = gemini ? "https://generativelanguage.googleapis.com" : "https://api.openai.com";
  const testOrigin = process.env.APP_ENV === "test" ? process.env.TEST_PLANNER_ORIGIN : undefined;
  const base = testOrigin ?? origin;
  if (process.env.APP_ENV === "test" && (!testOrigin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(testOrigin))) {
    throw new Error("The planner test origin must be a loopback server.");
  }
  const response = await fetch(base + (gemini ? "/v1beta/models/" + config.model + ":generateContent" : "/v1/chat/completions"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(gemini ? { "x-goog-api-key": key } : { Authorization: "Bearer " + key }),
    },
    body: JSON.stringify(gemini ? {
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: "user", parts: [{ text: facts }] }],
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: geminiSchema(outputSchema), maxOutputTokens: 8192 },
    } : {
      model: config.model,
      messages: [{ role: "developer", content: instruction }, { role: "user", content: facts }],
      max_completion_tokens: 8192,
      response_format: { type: "json_schema", json_schema: { name: "draft_rubric", strict: true, schema: outputSchema } },
    }),
    cache: "no-store", redirect: "error", signal,
  });
  if (response.status === 401 || response.status === 403 || (gemini && response.status === 400 && await invalidGeminiKey(response))) {
    throw new PlannerSetupError("Check the selected planner key and model access, then reload here.");
  }
  if (!response.ok) throw new Error("The planner could not generate a rubric.");
  const result: unknown = await response.json();
  const tokens = z.object({ usageMetadata: z.object({ promptTokenCount: z.number(), candidatesTokenCount: z.number() }).optional(),
    usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional() }).parse(result);
  const usage = gemini ? tokens.usageMetadata : tokens.usage;
  if (usage) onUsage?.(gemini
    ? { inputTokens: tokens.usageMetadata!.promptTokenCount, outputTokens: tokens.usageMetadata!.candidatesTokenCount }
    : { inputTokens: tokens.usage!.prompt_tokens, outputTokens: tokens.usage!.completion_tokens });
  const json = gemini
    ? geminiResult.parse(result).candidates[0].content.parts.map(part => part.text).join("")
    : openaiResult.parse(result).choices[0].message.content;
  return JSON.parse(json);
}
