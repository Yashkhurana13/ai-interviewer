import { randomUUID } from 'node:crypto';
import { test as base, expect } from './planner';
import { runJobs } from './mail.mjs';

const jobSecret = randomUUID() + randomUUID();
// For journeys where the app emails a candidate: `sendEmails` runs the queued jobs as the job runner
// does, and the worker's `mail` fixture (base.ts) is the stand-in mail service that receives them.
export const test = base.extend<{ sendEmails: () => Promise<string[]> }, {}>({
  appEnv: [async ({ appEnv }, use) => { await use({ ...appEnv, JOB_WORKER_SECRET: jobSecret }); }, { scope: 'worker' }],
  sendEmails: async ({ app }, use) => { await use(() => runJobs(app.baseURL, jobSecret)); },
});
export { expect };
