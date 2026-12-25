import type { BrowserContext } from '@playwright/test';

// The dev server can tell the page to reload at any moment, for example when another page is first
// compiled, which redraws the page under the test or undoes a link it just followed. A built app has no
// such messages, so base.ts drops them for every browser window a test opens. The rest pass: the page needs them to become usable.
const reloads = ['sync', 'addedPage', 'removedPage', 'reloadPage', 'serverComponentChanges', 'clientChanges', 'serverOnlyChanges', 'middlewareChanges', 'building', 'built'];
export const withoutHotReload = (context: BrowserContext) => context.routeWebSocket(/_next\/(webpack-)?hmr/, page => {
  const server = page.connectToServer();
  server.onMessage(message => { if (typeof message !== 'string' || !reloads.includes(JSON.parse(message).type)) page.send(message); });
});
