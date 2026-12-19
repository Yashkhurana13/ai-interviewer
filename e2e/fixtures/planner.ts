import { createServer } from 'node:http';
import { once } from 'node:events';
import { test as base, expect } from './base';
import { rubric } from '../../tests/plans/fixture';

// Replace only the external planner. The app still validates and persists its response.
export const test = base.extend({
  appEnv: [async ({}, use) => {
    const server = createServer(async (request, response) => {
      for await (const _chunk of request) { /* Consume only the external planner request. */ }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(rubric) }] } }] }));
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
