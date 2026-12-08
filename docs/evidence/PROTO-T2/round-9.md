# Roles and recruiter shell: round nine

The web workspace pinned React types to 19.2.14. Other installed packages used 19.3.3 from the root. These definitions disagreed about React keys and event handlers. The compiler rejected Tooltip, Sidebar, Button and other shared controls.

The web workspace now pins the same root version, 19.3.3. The lockfile removes the nested 19.2.14 copy. A clean `npm ci` installs one React type package. No runtime dependency, component, test or access rule changed.

## Checks

Before the repair, `npm run typecheck` reproduced the CI errors. After the repair, the same command passed. It passed again after a clean `npm ci`. `npm run build` also passed after that clean install, with local database configuration and placeholder provider credentials.

The unchanged HTTP test passed: `TEST_DATABASE_URL=<local-disposable-admin-url> npx tsx --test tests/roles/access.test.ts`. It exercised role persistence, access limits and reload after an app restart.

The unchanged browser test had two different results on this revision:

- The first run failed at the keyboard New role link. The page stayed on Roles. This run overlapped separate HTTP and live checks.
- The next run, alone, passed all assertions. Both routes passed the render checks in light and dark. Axe found no serious or critical violations. Width checks passed at 375, 390, 768 and 1440 px.

Command: `TEST_DATABASE_URL=<local-disposable-admin-url> WORKERS=1 npx playwright test e2e/specs/roles.spec.ts --project=desktop`.

The trace from the failed run showed repeated development refresh events. This observation does not establish the cause. The browser test remains flaky and unresolved. The isolated pass does not cancel the failure. No test changed.

Live run: on 2026-12-09, the app ran without provider mocks. Signed-out visits to Roles and New role returned to sign-in. The Roles API returned 401. The owner waived authenticated live Google creation because T22 replaces Google.

Owner review of the saved screens remains incomplete. Edge is absent locally.

## Cheap checks and limits

- `node .forge/design/ui-checks.js 'apps/web/src/app/(recruiter)/roles/new/page.tsx' 'apps/web/src/app/(recruiter)/roles/page.tsx' 'apps/web/src/app/(recruiter)/layout.tsx'`: passed with no problems.
- `git diff --check`: passed.

CI also refused the story approval because it does not match the current plan text. This worker did not change the plan or its approval. The coordinator must resolve that gate. Wider checks remain in CI.

The evidence note and index are the only files outside the task scope. They record the repair, observed results and remaining limits. No tracked image changed. No deployment occurred.
