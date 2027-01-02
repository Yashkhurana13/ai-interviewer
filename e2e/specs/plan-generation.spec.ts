import { test, expect } from '@playwright/test';
import { planningFixture } from '../../tests/plans/planning-fixture';
import { interviewPlan, rubric } from '../../tests/plans/fixture';

// Fix gemini-plan-requests. Contract: real HTTP planning persists only validated plans,
// repairs one invalid answer and stops after two. Regression: rejected array bounds,
// omitted numeric budgets or missing projects strand candidates/owners.
// New; closest interview-plan.test.ts and draft-plan.spec.ts do not prove in-request
// recovery. Only the third-party model is replaced; no production seam is needed.
test('plan generation repairs one invalid answer, enforces budgets and stops after two', async () => {
  test.setTimeout(240_000);
  const fixture = await planningFixture(interviewPlan);
  try {
    const badPlan = { ...interviewPlan, topics: interviewPlan.topics.map(t => ({ ...t, budgetSeconds: 900 })) };
    for (const recover of [true, false]) {
      let attempts = 0;
      fixture.model.plan = () => ++attempts === 1 || !recover ? badPlan : interviewPlan;
      const uploaded = await fixture.upload();
      const response = await fixture.job('build_plan', await fixture.claim('build_plan'));
      expect(response.status).toBe(recover ? 200 : 503);
      expect(attempts).toBe(2);
      const rows = (await fixture.database.query('SELECT plan FROM roles."InterviewPlan" WHERE "sessionId"=$1', [uploaded.sessionId])).rows;
      expect(rows.map(row => row.plan)).toEqual(recover ? [interviewPlan] : []);
    }
    const requests = fixture.model.requests.map(body => JSON.parse(body));
    const planning = requests.filter(body => body.generationConfig.responseJsonSchema.properties.topics);
    const facts = JSON.parse(planning[0].contents[0].parts[0].text);
    expect(facts.totalTopicSeconds).toBe(660);
    expect(facts.secondsPerRequiredTopic).toBe(330);
    for (const body of requests) {
      const keys: string[] = [];
      const visit = (value: unknown) => {
        if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { keys.push(key); visit(child); }
      };
      visit(body.generationConfig.responseJsonSchema);
      expect(keys).not.toContain('minItems'); expect(keys).not.toContain('maxItems');
    }
    fixture.model.unsafe = true;
    const before = fixture.model.calls;
    await fixture.upload();
    expect((await fixture.job('build_plan', await fixture.claim('build_plan'))).status).toBe(503);
    expect(fixture.model.calls - before).toBe(1);
    fixture.model.unsafe = false;
    fixture.model.status = 400;
    const beforeKey = fixture.model.calls;
    await fixture.upload();
    expect((await fixture.job('build_plan', await fixture.claim('build_plan'))).status).toBe(503);
    expect(fixture.model.calls - beforeKey).toBe(1);
    fixture.model.status = 200;


    const badDraft = { ...rubric, competencies: rubric.competencies.map(c => ({ ...c, area: 'technical' })) };
    for (const outcome of ['recover', 'invalid', 'key'] as const) {
      const recover = outcome === 'recover';
      let attempts = 0;
      fixture.model.status = outcome === 'key' ? 400 : 200;
      const beforeDraft = fixture.model.calls;
      fixture.model.plan = () => ++attempts === 1 || !recover ? badDraft : rubric;
      const created = await fetch(fixture.baseURL + '/api/v1/roles', { method: 'POST', headers: fixture.owner(),
        body: JSON.stringify({ title: 'Backend engineer', jobDescription: 'Build Go services', seniority: 'SDE 2', durationSeconds: 900 }) });
      expect(created.status).toBe(201);
      const role = (await created.json()).data;
      const result = await fetch(`${fixture.baseURL}/api/v1/roles/${role.id}/plans`, { method: 'POST', headers: fixture.owner(), body: '{}' });
      expect(result.status).toBe(recover ? 200 : outcome === 'key' ? 503 : 502);
      expect(attempts).toBe(outcome === 'key' ? 0 : 2);
      expect(fixture.model.calls - beforeDraft).toBe(outcome === 'key' ? 1 : 2);
      const saved = (await fixture.database.query('SELECT plan FROM roles."RoleRubricVersion" WHERE "roleId"=$1', [role.id])).rows;
      expect(saved.map(row => row.plan)).toEqual(recover ? [rubric] : []);
    }
  } finally { await fixture.stop(); }
});

// Independent transport contract: only Gemini loses array cardinality keywords;
// numeric/string constraints and OpenAI's full schema survive unchanged.
// New; closest draft.test.ts checks timeouts/keys, not wire schemas. No new seam.
test('Gemini schema omits nested array bounds while OpenAI retains the original schema', async () => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { generateRubric } = await import('../../apps/web/src/server/providers/llm.provider');
  const { plannerConfig } = await import('../../apps/web/src/server/providers/profiles');
  const schema = { type: 'object', properties: { topics: { type: 'array', minItems: 1, maxItems: 20,
    items: { type: 'object', properties: { probes: { type: 'array', minItems: 1, maxItems: 10,
      items: { type: 'string', minLength: 1, maxLength: 2000 } }, budgetSeconds: { type: 'integer', minimum: 1 } } } } } };
  const requests: { generationConfig: { responseJsonSchema: unknown }; response_format: { json_schema: { schema: unknown } } }[] = [];
  const server = createServer(async (request, response) => {
    let body = ''; for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url?.includes('generateContent')
      ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{}' }] } }] }
      : { choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }));
  });
  const previous = { APP_ENV: process.env.APP_ENV, TEST_PLANNER_ORIGIN: process.env.TEST_PLANNER_ORIGIN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No provider address');
    Object.assign(process.env, { APP_ENV: 'test', TEST_PLANNER_ORIGIN: `http://127.0.0.1:${address.port}`, GEMINI_API_KEY: 'test', OPENAI_API_KEY: 'test' });
    for (const profile of ['dev', 'showcase']) await generateRubric(plannerConfig(profile, 'test'), 'instruction', 'facts', undefined, schema);
    const expected = structuredClone(schema);
    const { minItems: _min, maxItems: _max, ...topics } = expected.properties.topics;
    const { minItems: _pmin, maxItems: _pmax, ...probes } = topics.items.properties.probes;
    expect(requests[0].generationConfig.responseJsonSchema).toEqual({ ...expected, properties: { topics: { ...topics,
      items: { ...topics.items, properties: { ...topics.items.properties, probes } } } } });
    expect(requests[1].response_format.json_schema.schema).toEqual(schema);
    expect(schema.properties.topics.minItems).toBe(1);
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
