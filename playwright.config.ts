import { defineConfig, devices } from '@playwright/test';
import { availableParallelism } from 'node:os';
const workers = Number(process.env.WORKERS ?? Math.max(1, Math.floor(availableParallelism() / 4)));
if (!Number.isInteger(workers) || workers < 1) throw new Error('WORKERS must be a positive integer.');
export default defineConfig({
  testDir: './e2e/specs', fullyParallel: false, workers, retries: 0, timeout: 180000,
  expect: { timeout: 20000 }, // CI keeps the blob report and also prints each failure, so a CI-only failure can be read from its log.
  reporter: process.env.CI ? [['blob'], ['list']] : [['list']],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // A pull request walks the complete journey in Edge too; the nightly run repeats every test there.
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' }, ...(process.env.EDGE_JOURNEY_ONLY && { testMatch: /complete-journey/ }) }],
});
