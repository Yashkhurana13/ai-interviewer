# SCHED screens: schedule interviews by email

Status: **approved by the owner (Yash Khurana) on 2026-12-08**, in chat, after reviewing the canvas page "Scheduling (SCHED, for approval)".

Canvas: https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB, page "Scheduling (SCHED, for approval)".
Every board has a State tweak that switches between the states listed below, a theme switch, and a dark copy on the same page.

Style: `DESIGN.md` and the signed PROTO canvas. That means the neutral shadcn greys, Geist type, and teal only for focus, the current step and the live state. Dates use YYYY-MM-DD and times use 24 hours.
v1 has one owner sign-in from environment settings (decision 0014). The recruiter screens show no team, recruiter roles or Google sign-in.

Images: `<board>-<state>-light.png` and `<board>-<state>-dark.png` in this folder, at 1440 px wide.

## S1 Add a candidate by email (recruiter)

Board `SchedAddCandidate`. It replaces the copy-link invite (R6) on the role's candidate page.

Components: AppSidebar, TopBar, Breadcrumb, ThemeToggle, PageHeader, **AddCandidateForm**, FormField, **FieldError**, Button (primary, secondary-sm), DataTable, StatusBadge (**email-status**), EmptyState.

| State | Image | What it shows |
|---|---|---|
| list | S1-AddCandidate-list | Name and email form with "Send booking link". Each candidate row shows the email status: Sent (with time), Queued ("Sending now") or Not sent, with the reason and a Retry button. The row also shows the booked time or "Not booked yet", and "View plan" once a plan exists. A note says Sent means the mail service accepted the email, not that it was opened. |
| validation | S1-AddCandidate-validation | Empty name and an incomplete email. Both fields are marked invalid, with a message under each. |
| empty | S1-AddCandidate-empty | No candidates yet; explains the booking-link flow. |

Not drawn: signed-out or no-permission. In v1 a signed-out visit goes to the owner sign-in screen. The rubric-not-approved state stays as R5 in the PROTO canvas.

## S2 Candidate's interview plan, read-only (recruiter)

Board `SchedCandidatePlan`, reached from "View plan" in S1.

Components: AppSidebar, TopBar, Breadcrumb, ThemeToggle, PageHeader, StatusBadge (**read-only**, **must-cover**), **Alert** (info), **PlanTimeBar**, **PlanTopicCard**, **ReserveQuestionTable** (on DataTable), **BuildRecord**, EmptyState, Skeleton (**plan**), MessageCard, Button (primary).

| State | Image | What it shows |
|---|---|---|
| ready | S2-CandidatePlan-ready | "Read-only" badge and a note that rubric edits don't change this plan. A time bar shows the topics (40 min) plus closing (5 min). Each topic shows its order, title, Must cover flag, minutes, the reason (rubric weight and resume link), the opening question and the follow-ups. It also shows 8 reserve questions, each with its type and an easier version for the technical ones, and a build record (time, rubric version, prompt version). There are no edit, regenerate or delete controls. |
| waiting-for-resume | S2-CandidatePlan-waiting-for-resume | The plan is pending until the candidate consents and uploads a resume. |
| building | S2-CandidatePlan-building | The resume is uploaded and the plan is being built, shown with placeholder blocks. The page updates by itself. |
| failed | S2-CandidatePlan-failed | Not built, with the reason and time. It says one more attempt runs 5 minutes before the start, and that if it fails the interview won't start. There is no retry button. |
| not-found | S2-CandidatePlan-not-found | The candidate is not in this role, or the link is old. It links back to the role. |

## S3 Candidate path (overview)

Board `SchedPath`, image S3-CandidatePath. The steps are: invitation email, book a time, consent, resume, wait, device check, interview. Each step is marked New, Changed or Same. The board also lists the changes to screens already signed off:

Components: **FlowStepCard**, StatusBadge (**change**: New, Changed, Same), ThemeToggle.

- The candidate step bar has five steps: Book a time, Consent, Resume, Wait, Interview.
- Consent shows the booked time.
- Resume continues to Wait.
- Device check and the room are reached only through Start.
- The interview timer counts to the booked end.
- The recruiter's copy-link invite is replaced by S1.

## S4 Book a time (candidate)

Board `SchedBooking`, opened from the invitation email.

Components: CandidateHeader, StepBar (**5 steps**), ThemeToggle, **Alert** (warning), **TimeZoneSelect**, Skeleton (**slot-picker**), **DayPicker**, **SlotPicker**, **FieldError**, **BookingSummary**, **BookedTimeCard**, **NextStepsList**, EmptyState, MessageCard, Button (primary).

| State | Image | What it shows |
|---|---|---|
| default | S4-Booking-default | The time zone is shown ("Picked from your browser") with a "Change time zone" select. There are two weeks of day buttons (7 at a time, with Previous week and Next week); days with no times are disabled. Start times are a radio grid. A summary shows the picked time in the candidate's zone and in UTC, next to "Book this time". The footer shows when the link expires. Changing the zone re-renders the days and times from the same UTC slots. |
| loading | S4-Booking-loading | Placeholder blocks and "Finding free times…". |
| no-slots | S4-Booking-no-slots | Every time in the next 14 days is taken; "Check again" and "Email the recruiter". |
| slot-taken | S4-Booking-slot-taken | Alert: the picked time was just booked by someone else and nothing was booked for the candidate. "Refresh times" is offered, and the taken time is gone from the grid. |
| validation | S4-Booking-validation | "Book this time" pressed with no time picked: "Pick a start time first." |
| confirmed | S4-Booking-confirmed | "Your interview is booked": the local time and UTC, a confirmation email sent, a reminder 10 minutes before, what happens next, the end time even if late, and "Continue to consent". Rebooking is not offered; the candidate is told to email the recruiter. |
| invalid-link | S4-Booking-invalid-link | The link is not recognised; open it again from the email, or ask the recruiter. |
| expired-link | S4-Booking-expired-link | The booking link expired before a time was booked; ask the recruiter for a new one. |

## S5 Waiting screen (candidate)

Board `SchedWaiting`. It comes after consent and resume and shows the name, the role, the local time and UTC.

Components: CandidateHeader, StepBar (**5 steps**), ThemeToggle, StatusBadge (**session-state**), **BookedTimeCard** (detailed), **LockedStartCard** (locked, unlocked) with **Countdown**, **Alert** (warning), MessageCard, **ReadinessChecklist**.

| State | Image | What it shows |
|---|---|---|
| locked | S5-Waiting-locked | "Starts in 12 min". Start is disabled with a lock and the text "Start unlocks at 15:00 … it unlocks by itself". A checklist shows consent, resume and browser advice. |
| unlocked | S5-Waiting-unlocked | Start is enabled and leads to the device check. It shows the end time. |
| late | S5-Waiting-late | "You can still join": 33 minutes left, and the interview still ends at 15:45. The device check counts toward the remaining time. |
| not-ready | S5-Waiting-not-ready | The interviewer could not be prepared. It says this is not the candidate's fault and offers "Email the recruiter". |
| ended | S5-Waiting-ended | Missed: the booked time has passed and the link no longer opens the interview. It offers "Email the recruiter" and the data options. |

## S6 Emails (candidate)

Board `SchedEmails`, image S6-Emails. It shows three emails side by side, each with its subject, sender and send time:

Components: **EmailLayout**, **EmailTimeBlock**, **EmailButton**.

1. **Invitation:** what the interview is and that a person decides. A "Pick a time" button, the full link as text, and when the link expires (local time and UTC).
2. **Booking confirmed:** the time in the candidate's zone and in UTC, asks for consent and resume now, explains Start unlocking and the fixed end. "Open your interview page".
3. **Reminder, 10 minutes before:** the time in the candidate's zone and in UTC, browser and room advice, "Open your interview page".

## Components and tokens (seed for the design-system story)

Owner decision, 2026-12-08: the app gets its own design system built on shadcn/ui. It has tokens for colour, type, spacing, radius and motion, a shared component library on top of shadcn, and a page documenting each component that grows out of `DESIGN.md`. There is no other UI library and no Figma.

How the canvas shows this:
- Each component block on the SCHED boards carries `data-component="<Name>"`, plus `data-variant` where one applies, so the mapping below can be checked against the boards.
- Spacing, radius and type sizes on the SCHED boards are written as the token variables below, not fixed pixels.
- Colours were already variables.
- The canvas has no shared component files, so each board still repeats the markup. The design-system story turns each name into one shadcn-based component.
- The PROTO boards are not retagged yet. They use the same patterns with fixed pixel values.

Status, compared with the PROTO canvas:
- **New:** not on the PROTO canvas.
- **Changed:** on PROTO, but SCHED changes it.
- **From PROTO:** the same pattern already drawn on PROTO, named here for the first time.

On the screen lines above, bold marks a component or variant that is New or Changed.

### Components

| Component | Built on (shadcn) | Status | Variants | Used in |
|---|---|---|---|---|
| AppSidebar | Sidebar | Changed | v1 shows only Roles and an "Owner sign-in" footer; no Team, Compare or recruiter names (decision 0014) | S1, S2 |
| TopBar | — (layout) | From PROTO | with breadcrumb and theme switch; the search box is dropped on SCHED screens | S1, S2 |
| Breadcrumb | Breadcrumb | From PROTO | — | S1, S2 |
| ThemeToggle | Button (ghost, icon) | From PROTO | — | all |
| PageHeader | — (layout) | From PROTO | title, status badge, meta line, actions | S1, S2 |
| CandidateHeader | — (layout) | From PROTO | organisation, role and length | S3–S5 |
| StepBar | — (ordered list) | Changed | 5 steps: Book a time, Consent, Resume, Wait, Interview (PROTO had 4) | S4, S5 |
| Button | Button | From PROTO | primary, secondary, ghost, small; scale 0.97 on press | all |
| FormField | Label + Input | From PROTO | — | S1 |
| FieldError | — (text with icon) | New | under a field, linked by `aria-describedby`; marks the field `aria-invalid` | S1, S4 |
| Select | Select | From PROTO | — | inside TimeZoneSelect |
| StatusBadge | Badge | Changed | new variants: email-status (Queued, Sent, Not sent), session-state (all set, it's time, started, can't start, missed), read-only, must-cover, change (New, Changed, Same); always an icon plus a word | S1, S2, S3, S5 |
| DataTable | Table | From PROTO | scrolls in its own box at narrow widths | S1, S2 |
| EmptyState | — (card, dashed) | From PROTO | icon, title, one line, optional action | S1, S2, S4 |
| MessageCard | Card | From PROTO | link expired, link not recognised, can't start, missed, not built; badge, title, explanation, one action | S2, S4, S5 |
| Alert | Alert | New (one-off cards on PROTO) | info (neutral), warning (amber border and icon); error stays as on PROTO | S2, S4, S5 |
| Skeleton | Skeleton | From PROTO | slot-picker, plan | S2, S4 |
| AddCandidateForm | Form + Input + Button | New | idle, invalid, sending | S1 |
| TimeZoneSelect | Select | New | shows the current zone with its UTC offset and "Picked from your browser"; lists IANA zones | S4 |
| DayPicker | RadioGroup (buttons) | New | 7 days a page, Previous and Next week, disabled "No times" day | S4 |
| SlotPicker | RadioGroup (buttons) | New | grid of start times in the chosen zone; selected and taken states | S4 |
| BookingSummary | Card | New | nothing picked; picked (local time and UTC) with the Book button | S4 |
| BookedTimeCard | Card | New | compact (S4 confirmed), detailed with candidate and role (S5) | S4, S5 |
| NextStepsList | Card + ordered list | New | — | S4 |
| LockedStartCard | Card + Button | New | locked (disabled Start, unlock time), unlocked (Start enabled) | S5 |
| Countdown | — (text, `aria-live`) | New | minutes until start | S5 |
| ReadinessChecklist | Card + list | New | done item, advice item | S5 |
| PlanTimeBar | — (bar, `role="img"`) | New | one segment per topic, must-cover darker, closing in muted | S2 |
| PlanTopicCard | Card | New | order, title, must-cover badge, minutes, reason, opening question, follow-ups; read-only | S2 |
| ReserveQuestionTable | Table | New | technical with an easier version, behavioural | S2 |
| BuildRecord | — (mono text) | New | build time, rubric version, prompt version | S2 |
| FlowStepCard | Card (link) | New | number, change badge, name, note | S3 |
| EmailLayout | — (email-safe HTML) | New | header, title, greeting, body, button, plain link, footer | S6 |
| EmailTimeBlock | — (bordered box) | New | local time, zone name and UTC | S6 |
| EmailButton | — (email-safe link) | New | primary only | S6 |

### Tokens

Colour (already in `DESIGN.md`; the canvas uses short variable names):

| Token (`DESIGN.md`) | Canvas variable | Status |
|---|---|---|
| background, foreground, card, muted, muted-foreground, border | `--bg`, `--fg`, `--card`, `--muted`, `--mfg`, `--border` | From PROTO |
| primary, primary-foreground | `--pri`, `--pfg` | From PROTO |
| accent, accent-soft | `--acc`, `--accs` | From PROTO; SCHED uses accent only for focus, the current step and the "it's time" state |
| success, warning, destructive | `--ok`, `--warn`, `--bad` | From PROTO; SCHED adds warning borders on Alert |

Spacing (`--space-N`, N = Tailwind step, so `--space-4` = 16 px):

| Tokens | Status |
|---|---|
| `--space-1` 4, `--space-2` 8, `--space-4` 16, `--space-6` 24, `--space-8` 32 | From PROTO (`DESIGN.md` xs to xl) |
| `--space-0-5` 2, `--space-1-5` 6, `--space-2-5` 10, `--space-3` 12, `--space-3-5` 14, `--space-5` 20, `--space-7` 28, `--space-10` 40, `--space-12` 48, `--space-14` 56, `--space-16` 64 | New names. PROTO already used these values as fixed pixels; `DESIGN.md` should list them. |

Radius: `--radius-sm` 6, `--radius-md` 8, `--radius-lg` 12, `--radius-full` 999. These are From PROTO, now named. The 10 px icon tiles on PROTO become `--radius-md`.

Type (Geist; Geist Mono for times and versions):

| Token | Size | Status |
|---|---|---|
| `--text-xs`, `--text-sm`, `--text-base`, `--text-md`, `--text-lg`, `--text-xl`, `--text-2xl` | 12, 13, 14, 16, 20, 24, 30 | From PROTO (`DESIGN.md` scale), now named |
| `--text-2xs` | 11 | New. Used only for dates on DayPicker buttons; the design system should decide whether to keep it or widen the buttons and use 12. |
| `--text-email` | 15 | New. Email body only, for mail clients. |

Size and motion:

| Token | Value | Status |
|---|---|---|
| `--control-h` | 36 px | From PROTO (buttons, inputs, slots) |
| `--control-h-lg` | 44 px | From PROTO (table rows, big Start button) |
| `--duration-fast` | 150 ms | From PROTO (hover colour) |
| `--duration-press` | 160 ms | From PROTO (button press) |
| `--ease-out` | cubic-bezier(.23, 1, .32, 1) | From PROTO |

Reduced motion turns all of these off, as on PROTO.

## Open points for the owner

- Sender address and reply address. The drafts use `interviews@kestrel-labs.example` and point questions to `hiring@kestrel-labs.example`. Both are placeholders until a verified Resend sender is set.
- The time zone list shows five common zones. The built screen should offer every IANA zone, with the browser's zone first.
- Sample names, roles and times are examples only.
