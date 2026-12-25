import { createServer } from 'node:http';
import { once } from 'node:events';
import { test as base, expect } from './base';
import { interviewPlan, rubric } from '../../tests/plans/fixture';

// What the scoring model answers next. A scorecard test sets it before it runs the scoring job.
// 'unavailable' makes the scoring service refuse the call.
export const scorer: { answer: unknown } = { answer: null };

// 'unusable' makes the planning model answer with something that is not a plan.
export const planner: { answer: 'plan' | 'unusable' } = { answer: 'plan' };

// Replace only the external planner. The app still validates and persists its response.
export const test = base.extend({
  appEnv: [async ({}, use) => {
    const server = createServer(async (request, response) => {
      let body = ''; for await (const chunk of request) body += chunk;
      // The role rubric draft, or one of the two calls that build a candidate plan.
      const properties = JSON.parse(body).generationConfig.responseJsonSchema?.properties ?? {};
      const result = properties.containsInstructions ? { containsInstructions: false } : properties.topics ? (planner.answer === 'plan' ? interviewPlan : {})
        : properties.summary ? scorer.answer : rubric;
      if (properties.summary && scorer.answer === 'unavailable') { response.statusCode = 503; response.end(); return; }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] }));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Planner did not listen.');
      await use({ PROVIDER_PROFILE: 'dev', GEMINI_API_KEY: 'test-key', TEST_PLANNER_ORIGIN: `http://127.0.0.1:${address.port}` });
    } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }, { scope: 'worker' }],
});
export { expect };
