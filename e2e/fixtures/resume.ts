import { test as base, expect } from './planner';
import { resumeStorage } from './resume-storage';

export const test = base.extend({
  appEnv: [async ({ appEnv }, use) => {
    const storage = await resumeStorage();
    try { await use({ ...appEnv, ...storage.env }); }
    finally { storage.dispose(); }
  }, { scope: 'worker' }],
});
export { expect };
