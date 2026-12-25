import { test as base, expect, mergeTests } from '@playwright/test';
import { createEnvironment, startApp } from './app.mjs';
import { signInAsOwner } from '../api/owner';
import { withoutHotReload } from './no-reload';

type Environment = Awaited<ReturnType<typeof createEnvironment>>;
// `mail` is the stand-in mail service the app sends candidate email to (mail.mjs).
type WorkerFixtures = { app: { baseURL: string }; ownerState: string; appEnv: Record<string, string>; environment: Environment; mail: Environment['mail'] };
const appTest = base.extend<{}, WorkerFixtures>({
  browser: [async ({ browser }, use) => {
    const open = browser.newContext.bind(browser);
    browser.newContext = async options => { const context = await open(options); await withoutHotReload(context); return context; };
    try { await use(browser); } finally { browser.newContext = open; }
  }, { scope: 'worker' }],
  baseURL: async ({ app }, use) => { await use(app.baseURL); },
  appEnv: [{}, { scope: 'worker', option: true }],
  environment: [async ({}, use) => {
    const environment = await createEnvironment();
    try { await use(environment); } finally { await environment.dispose(); }
  }, { scope: 'worker' }],
  mail: [async ({ environment }, use) => { await use(environment.mail); }, { scope: 'worker' }],
  app: [async ({ appEnv, environment }, use) => {
    let app;
    try { app = await startApp({ ...environment.env, ...appEnv }); await use(app); }
    catch (error) { console.error(app?.output()); throw error; }
    finally { await app?.stop(); }
  }, { scope: 'worker' }],
  ownerState: [async ({ browser, app }, use, workerInfo) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${app.baseURL}/sign-in`);
      await signInAsOwner(page);
      await expect(page.getByRole('heading', { name: 'Roles', exact: true })).toBeVisible();
      const path = workerInfo.project.outputDir + `/owner-${workerInfo.workerIndex}.json`;
      await context.storageState({ path });
      await use(path);
    } finally { await context.close(); }
  }, { scope: 'worker' }],
});
export const test = mergeTests(appTest);
export { expect };
