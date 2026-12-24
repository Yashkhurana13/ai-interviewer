# Roles and recruiter shell: round seven

The recruiter shell now uses the Sidebar from `npx shadcn@4.21.4 view sidebar`, registry style `new-york-v4`. It uses the registry provider, cookie persistence, desktop gap and container, mobile sheet, group, menu, header, footer and rail. The shell composes those parts.

The copy uses the app's installed Radix packages, class helper and approved theme tokens. It omits unused optional blocks. Widths remain 220 px on desktop and 280 px in the mobile sheet. Collapse stays immediate. Controls retain the shared press feedback and reduced-motion rule.

The mobile sheet returns focus to the external navigation trigger. The recruiter layout reads the seven-day `sidebar_state` cookie on the server. No dependency, screen, authentication rule, endpoint or database rule changed.

## Inspection

The inspection used a Next app and a disposable Postgres database. The shared fixture mocked Google only at its OAuth boundary. The owner waived the authenticated real-provider check. The later login task owns the login replacement.

The browser inspection created a role, reloaded its saved row, measured a 44 px row, triggered validation and checked that focus moved to Title. It checked offline recovery, retained entries after theme changes, and search dismissal and focus. Mobile navigation closed with Escape and the Roles link. The cookie contained `false` after keyboard collapse, and the sidebar stayed collapsed after reload. Sign-out returned to sign-in. The protected Roles route also returned to sign-in.

The render checker passed for Roles and New role in light and dark. Axe reported no serious or critical violations on either route in either theme. Neither route had horizontal page overflow at 375, 390, 768 or 1440 px. These inspections used the shared render checker and app fixture. They do not replace the browser test result below.

The four PNG images now show this revision at 1440 × 1000. One batched inspection compared both routes and themes with the approved images. Sidebar width, header height, content gaps, form width, neutral surfaces and type remain consistent. Four images changed. No images were added or removed. Binary files have no text line counts.

Owner review at the computer remains pending. Edge was not available locally. Wider checks remain in CI.

## Remaining test failure

The unchanged `e2e/specs/roles.spec.ts` fails before its interactive journey, at the JavaScript-disabled context's accessible Create role button assertion. Next sends the disabled form inside a hidden streamed container while it displays `Loading roles…`. With JavaScript disabled, the inline script that reveals that container does not run. The Title locator finds a disabled input, but the accessible button locator cannot find the hidden button. The disabled controls are present in the response.

The diagnostic comparison temporarily restored all five changed code files from the pre-repair commit and then restored the repair files. The original complete browser journey passed in that comparison. A second diagnostic with the original code reproduced the hidden streamed form on a warm request, after a first request displayed it. This behavior remains unresolved, and we do not classify it as unrelated. The diagnostic pass does not clear the failed check. No test or route behavior changed to hide the failure.

Observed commands:

- `TEST_DATABASE_URL=<local-disposable-admin-url> WORKERS=1 npx playwright test e2e/specs/roles.spec.ts --project=desktop`: failed at the JavaScript-disabled Create role assertion.
- Browser inspection through the shared app fixture: passed creation, persistence, shell controls, cookie reload, both render checks, axe, width checks and sign-out as described above.
- The roles HTTP and database test remains the proof for access and persistence. This shell-only repair did not rerun it. Wider tests and type checks remain in CI.
- `node .forge/design/ui-checks.js <all five changed UI files>`: passed, with no problems.
- `git diff --check`: passed.

The only production file outside this task's exact path list is `apps/web/src/app/globals.css`: it maps the registry sidebar colour names to the approved theme. This note, the evidence index and four refreshed PNGs record the required screen inspection.
