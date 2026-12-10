import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDraftPlan } from "../../apps/web/src/server/plans/draft.contract";
import { generateRubric } from "../../apps/web/src/server/providers/llm.provider";
import { plannerConfig } from "../../apps/web/src/server/providers/profiles";
import { rubric } from "./fixture";

test("the rubric must have valid weights, timings, anchors and no approval fields", () => {
  assert.deepEqual(parseDraftPlan(rubric, 900), rubric);
  assert.throws(() => parseDraftPlan({ ...rubric, approved: true }, 900));
  assert.throws(() => parseDraftPlan({ ...rubric, competencies: [{}] }, 900));
  assert.throws(() => parseDraftPlan({
    ...rubric, competencies: rubric.competencies.map(item => ({ ...item, weight: 1 })),
  }, 900));
  assert.throws(() => parseDraftPlan(rubric, 2700));
});

test("profile config selects its adapter and the adapter surfaces timeouts", async context => {
  const gemini = plannerConfig("dev");
  const openai = plannerConfig("showcase");
  assert.equal(gemini.provider, "gemini");
  assert.equal(openai.provider, "openai");
  assert.throws(() => plannerConfig("unrecognized"));
  const previousKey = process.env.GEMINI_API_KEY;
  const previousOrigin = process.env.TEST_PLANNER_ORIGIN;
  process.env.GEMINI_API_KEY = "test-key";
  process.env.TEST_PLANNER_ORIGIN = "http://127.0.0.1:12345";
  context.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousOrigin === undefined) delete process.env.TEST_PLANNER_ORIGIN;
    else process.env.TEST_PLANNER_ORIGIN = previousOrigin;
  });
  const timeout = new DOMException("The request timed out.", "TimeoutError");
  const request = context.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    assert.equal(options.signal?.reason, timeout);
    throw timeout;
  });
  await assert.rejects(generateRubric(gemini, "System instructions", "Job description", AbortSignal.abort(timeout)), { name: "TimeoutError" });
  assert.equal(request.mock.callCount(), 1);
});
