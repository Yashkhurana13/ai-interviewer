# Roles and recruiter shell: round eight

Removed `apps/web/src/app/(recruiter)/roles/loading.tsx`. This file put both Roles and New role inside a Next route fallback. Next sent the form inside a hidden container and used JavaScript to reveal it. Without JavaScript, the accessible Create role button was absent.

The server now sends the visible form after the access checks finish. The layout and New role page retain their fresh access checks. The form controls stay disabled until React is ready. A slow request now waits for the page instead of the route fallback.

## Proof

The unchanged `e2e/specs/roles.spec.ts` failed before the repair at the accessible Create role assertion. The same command passed after the repair: one desktop Chromium test passed. No test changed.

Command: `TEST_DATABASE_URL=<local-disposable-admin-url> WORKERS=1 npx playwright test e2e/specs/roles.spec.ts --project=desktop`.

The complete test then exercised keyboard creation, validation, empty and no-match states, offline recovery, theme changes, saved role reload, dialogs, sidebar persistence and sign-out. Both routes passed `.forge/design/render-check.mjs` in light and dark. Axe reported no serious or critical violations. Page overflow checks passed at 375, 390, 768 and 1440 px.

The unchanged `tests/roles/access.test.ts` remains the proof for membership, organisation and assignment limits, transactional history and persistence after an app restart. This repair changes no data or access rule, and did not rerun that test. Wider tests and type checks remain in CI.

## Browser inspection

A separate inspection used the app and disposable Postgres. Only Google HTTP calls used the shared provider mock. The first New role request and two warm requests each exposed the visible, disabled form with JavaScript disabled.

An extra inspection assertion for the no-script recovery message failed. The form was visible, but that message was absent. The repeat inspection confirmed the required visible, disabled controls and recorded the absent message separately. This observation remains for follow-up. The required browser test stayed unchanged.

The inspection created and reloaded a saved role. It checked validation focus, offline recovery, retained form entries across themes, search dismissal, mobile navigation, keyboard collapse and cookie persistence. A collapsed table row measured 44 px. The render, axe and width checks passed again in both themes.

One batched visual inspection compared both routes and themes with the four approved Roles and New role images. The 220 px sidebar, 56 px header, 24 px page gaps, 720 px form and neutral theme remain consistent. Labels, focus and text remained readable. Controls retain the shared press feedback and reduced-motion behavior. No animation changed.

| Before | After | Why |
| --- | --- | --- |
| The route fallback hid the form without JavaScript. | The response exposes the disabled form. | The user can see the form before React starts. |

The temporary inspection images remain under ignored `e2e/.work/round-8/`. No tracked image changed. The four saved screen images from round seven remain the owner-review set. Owner review at the computer is still required. Edge is not installed locally.

Live run: on 2026-12-09, the app ran without a provider mock or browser interception. Signed-out visits to Roles and New role returned to sign-in. The Roles API returned 401. The owner waived authenticated live Google creation because the later login task replaces Google. No deployment occurred.

## Cheap checks and scope

- `node .forge/design/ui-checks.js 'apps/web/src/app/(recruiter)/roles/new/page.tsx' 'apps/web/src/app/(recruiter)/roles/page.tsx' 'apps/web/src/app/(recruiter)/layout.tsx'`: passed with no problems.
- `git diff --check`: passed.

The removed route fallback is outside the original exact scope list. The round-eight brief explicitly names its removal as a repair. This note and the evidence index record the checks. No dependency, endpoint, database rule or authentication rule changed.
