# Roles and recruiter shell evidence

Built on 2026-12-07. This evidence covers Roles and New role only. Plan drafting, candidate counts, scorecards and the later screens remain with their own tasks. Creation saves a draft and returns to Roles; it does not claim to draft a plan.

Update, 2026-12-08: the owner removed Google sign-in from v1 and assigned its replacement to part T22. The owner instructed T2 to skip the live Google check. Owner review of the saved screens remains pending at the computer. See [the round-three handoff](round-3.md).

Round nine aligns the React type package versions after the CI compiler failure. A clean install, type check, build and HTTP test passed. The browser test failed once, then passed alone. Its flakiness remains unresolved. The story approval gate also remains for the coordinator. See [the round-nine checks and limits](round-9.md).

Round eight removes the route loading boundary that hid the New role form when JavaScript was disabled. The unchanged browser test failed before this repair and passed afterward. Both themes, render checks, accessibility checks and width checks passed. See [the round-eight checks and limits](round-8.md). The [round-seven failure](round-7.md) remains as historical evidence. Its four screen images remain the saved owner-review set.

The running app uses real HTTP endpoints and disposable Postgres 18 databases. The shared browser fixture mocks Google only at the OAuth boundary. The screen records below were created through the form; the organisation and email are test records, not approved canvas sample data.

## Screens and interaction review

Compared the supplied light and dark Roles and New role images with the running screens. The five facts used for the look check were the 220 px sidebar, 56 px header, 24 px content spacing, 720 px form and neutral surfaces with teal selection/focus. The supplied Geist type, theme tokens and one primary action are retained. Ordinary collapsed table rows measure 44 px; opening the stored description expands its row.

- [Roles, light](roles-light.png)
- [Roles, dark](roles-dark.png)
- [New role, light](new-role-light.png)
- [New role, dark](new-role-dark.png)

One batched visual and interaction inspection found row density and status colour issues. Both were corrected, then all four screens were inspected once more. The interaction review covered press feedback, reduced motion, visible focus, theme changes without losing form entries, search and navigation dismissal with Escape, focus returning to the trigger, and narrow-screen navigation. Buttons use the shared 160 ms curve; frequent keyboard actions have no added animation. Search and navigation use Radix dialogs. Native select, radio and confirmation controls retain their platform keyboard behaviour.

The browser check uses `.forge/design/render-check.mjs` for both routes and themes. Axe found no serious or critical violations. Page overflow checks passed at 375, 390, 768 and 1440 px. Table overflow stays inside its own container. Offline mode explains that the user must reconnect and disables creation. Validation focuses the first invalid field. Before React is ready, form controls wait instead of allowing a native GET submission that discards the entries.

The external canvas's other states could not be opened during this work. Empty, no-match, loading, invalid, offline, storage-failure and access-denied states use the existing app's accessible state components and plain recovery actions. Owner review against the supplied designs remains pending; this is builder inspection, not owner approval.

## Proof

`tests/roles/access.test.ts` passed through the running endpoint and Postgres. It covers signed-out and foreign-organisation denial, fresh membership, assignment-limited reads, admin visibility, strict request validation, creator assignment, transactional history, title/status filtering, pagination, failed storage rollback, page failure recovery, assignment removal, removed membership and persistence after restarting the app process. Google account admission remains owned by the existing core tests.

`e2e/specs/roles.spec.ts` passed in desktop Chromium. It covers keyboard creation, form errors, empty and no-match states, offline recovery, input retention on theme changes, reload, stored description and duration, search/navigation focus, sidebar persistence, sign-out and protected routing. It also runs the screen, accessibility and width checks above. Both new tests first failed against the missing implementation. The focus and pre-hydration regressions also failed before their repairs and passed afterward. No existing test was weakened.

Focused commands and observed results:

- `TEST_DATABASE_URL=<disposable-local-admin-url> npx tsx --test tests/roles/access.test.ts`: one test passed.
- `TEST_DATABASE_URL=<disposable-local-admin-url> WORKERS=1 npx playwright test e2e/specs/roles.spec.ts --project=desktop`: one test passed.
- `npx prisma generate` and `npx prisma validate`: passed.
- Prisma migration diff from all migrations to `prisma/schema`, using a separate disposable shadow database: empty migration.
- `node .forge/design/ui-checks.js <all changed UI files>`: no problems.
- `git diff --check`: passed.
- Edge browser attempt: could not launch because Microsoft Edge is not installed. No Edge assertions ran. Edge and wider checks remain for CI.

Live run, 2026-12-07: started the actual app without the Google mock and visited `/roles` and `/roles/new` while signed out. Both returned to Google sign-in; `/api/v1/roles` returned 401. An authenticated live creation without provider mocks could not run because real Google credentials were not available. The owner removed that Google check from T2 on 2026-12-08. No deployment or provider provisioning was performed.

## Necessary files outside the exact scope list

- `apps/web/src/app/globals.css`: approved shell theme aliases, focus and content layout.
- `apps/web/src/components/ui/button.tsx`: shared link composition and small/secondary shell controls.
- `apps/web/src/components/ui/dialog.tsx`: Radix dialog parts used by command search and the sheet.
- `apps/web/src/app/(recruiter)/roles/loading.tsx`: removed in round eight so the server response exposes the New role form before JavaScript starts.
- `apps/web/src/app/sign-in/page.tsx`: authenticated entry to Roles.
- `apps/web/src/app/sign-in/controls.tsx`: prevent unreadable intermediate colours when changing theme.
- `prisma/schema/base.prisma`: register the roles schema and Prisma partial-index support.
- `prisma/migrations/02-roles-records/migration.sql`: role tables, named constraints, indexes and audit triggers after the required extensions are installed by `02-roles`.
- This evidence file and its four PNG files: required light/dark render evidence.

The feature generator refused this non-starter app because the expected starter lint configuration was absent. Its instruction was to build the feature by hand in the existing app; that fallback was followed. No starter feature, dashboard, team or settings screen was installed.
