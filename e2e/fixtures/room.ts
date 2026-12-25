import { randomUUID } from 'node:crypto';
import { test as base, expect } from './resume';
import { livekitServer } from './livekit';

type Livekit = Awaited<ReturnType<typeof livekitServer>>;
const jobSecret = randomUUID() + randomUUID();
export const test = base.extend<{ buildPlans: () => Promise<void>; failingJobs: () => Promise<void> }, { livekit: Livekit }>({
  livekit: [async ({}, use) => {
    const server = await livekitServer();
    try { await use(server); }
    finally { server.dispose(); }
  }, { scope: 'worker' }],
  appEnv: [async ({ appEnv, livekit }, use) => {
    await use({ ...appEnv, ...livekit.env, JOB_WORKER_SECRET: jobSecret });
  }, { scope: 'worker' }],
  // Run the queued jobs through the real worker endpoints, as the job runner does.
  // One pass of the job runner over every job that is due, for a test where a job is meant to fail:
  // a failed job is reported back to the queue, as the runner does, and tried again when next due.
  failingJobs: async ({ app }, use) => {
    await use(async () => {
      const call = (action: string, body = {}) => fetch(`${app.baseURL}/api/internal/jobs/${action}`, { method: 'POST',
        headers: { Authorization: `Bearer ${jobSecret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      for (let next = (await (await call('claim')).json()).data; next; next = (await (await call('claim')).json()).data) {
        const receipt = { id: next.id, claimToken: next.claimToken };
        if (!(await call(next.type, receipt)).ok) await call('fail', receipt);
      }
    });
  },
  buildPlans: async ({ app }, use) => {
    await use(async () => {
      const job = async (action: string, body = {}) => {
        const response = await fetch(`${app.baseURL}/api/internal/jobs/${action}`, { method: 'POST',
          headers: { Authorization: `Bearer ${jobSecret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        expect(response.status, await response.clone().text()).toBe(200);
        return (await response.json()).data;
      };
      const run = async (action: string, body: unknown) => fetch(`${app.baseURL}/api/internal/jobs/${action}`, { method: 'POST',
        headers: { Authorization: `Bearer ${jobSecret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      for (let next = await job('claim'); next; next = await job('claim')) {
        const receipt = { id: next.id, claimToken: next.claimToken };
        // An ended interview from an earlier test queues its recording join. These tests run no
        // recorder, so that job cannot finish here; the job runner would retry it. It is not this test's subject.
        if (next.type === 'stitch_recording') await run(next.type, receipt);
        else await job(next.type, receipt);
      }
    });
  },
});
export { expect };
