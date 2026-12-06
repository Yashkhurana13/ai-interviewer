import { test as base, expect, mergeTests } from '@playwright/test';
import { createEnvironment, startApp } from './app.mjs';
import { signInWithGoogle } from '../api/google';

type WorkerFixtures = { app: { baseURL: string }; ownerState: string };
const appTest = base.extend<{}, WorkerFixtures>({
  baseURL: async ({ app }, use) => { await use(app.baseURL); },
  app: [async ({}, use) => {
    const environment = await createEnvironment();
    let app;
    try { app = await startApp(environment.env); await use(app); }
    catch (error) { console.error(app?.output()); throw error; }
    finally { await app?.stop(); await environment.dispose(); }
  }, { scope: 'worker' }],
  ownerState: [async ({ browser, app }, use, workerInfo) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${app.baseURL}/sign-in`);
      await signInWithGoogle(page);
      await expect(page.getByRole('heading', { name: /Signed in to/ })).toBeVisible();
      const path = workerInfo.project.outputDir + `/owner-${workerInfo.workerIndex}.json`;
      await context.storageState({ path });
      await use(path);
    } finally { await context.close(); }
  }, { scope: 'worker' }],
});
export const test = mergeTests(appTest);
export { expect };
