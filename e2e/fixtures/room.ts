import { randomUUID } from 'node:crypto';
import { test as base, expect } from './resume';
import { livekitServer } from './livekit';

type Livekit = Awaited<ReturnType<typeof livekitServer>>;
const jobSecret = randomUUID() + randomUUID();
export const test = base.extend<{ buildPlans: () => Promise<void> }, { livekit: Livekit }>({
  livekit: [async ({}, use) => {
    const server = await livekitServer();
    try { await use(server); }
    finally { server.dispose(); }
  }, { scope: 'worker' }],
  appEnv: [async ({ appEnv, livekit }, use) => {
    await use({ ...appEnv, ...livekit.env, JOB_WORKER_SECRET: jobSecret });
  }, { scope: 'worker' }],
  // Run the queued jobs through the real worker endpoints, as the job runner does.
  buildPlans: async ({ app }, use) => {
    await use(async () => {
      const job = async (action: string, body = {}) => {
        const response = await fetch(`${app.baseURL}/api/internal/jobs/${action}`, { method: 'POST',
          headers: { Authorization: `Bearer ${jobSecret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        expect(response.status, await response.clone().text()).toBe(200);
        return (await response.json()).data;
      };
      for (let next = await job('claim'); next; next = await job('claim')) await job(next.type, { id: next.id, claimToken: next.claimToken });
    });
  },
});
export { expect };
