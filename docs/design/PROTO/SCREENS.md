# PROTO screens

Source: the signed canvas https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (decision 0009). Each screen is captured at 1440 px in light and dark, in its main state; the canvas holds every other state (empty, loading, error, no permission). The look is in `DESIGN.md`.

| # | Screen | Build | Images |
|---|---|---|---|
| 1 | Sign in with email and password (owner account, decision 0014) | Build: now | 01-SignIn-light.png, 01-SignIn-dark.png |
| 2 | Roles | Build: now | 02-Roles-* |
| 3 | New role from a job description | Build: now | 03-NewRole-* |
| 4 | Plan and rubric editor, approval | Build: now | 04-PlanEditor-* |
| 5 | Candidate list for a role | Build: now | 05-RoleCandidates-* |
| 6 | Invite a candidate (link only; email is later) | Build: now | 06-Invite-* |
| 7 | Scorecard with evidence quotes (completed, and partial for an interview that ended early) | Build: now | 07-Scorecard-light/dark.png, 07-Scorecard-partial-light/dark.png |
| 8 | Consent | Build: now | 08-Consent-* |
| 9 | Resume upload | Build: now | 09-Resume-* |
| 10 | Device check and practice question | Build: now | 10-DeviceCheck-* |
| 11 | Live interview room | Build: now | 11-InterviewRoom-* |
| 12 | Closing | Build: now | 12-Closing-* |

Build: later, on the canvas only: recording with synced transcript, compare candidates, record the decision, team, rejoin after a drop.

Notes for the build:
- The canvas's "Continue as Priya Raman (demo)" link on sign-in is a canvas shortcut; the app has the single owner email and password sign-in only (decision 0014).
- Show the score as "5 / 5" on one line; the canvas lets it wrap.
- The candidate's self-view shows their initials; never "AI", which reads as the interviewer.
- Sample names and the "Kestrel Labs" organisation are canvas data; the app uses real records.

## Canvas updates after sign-off

On 2026-12-09 the owner asked to bring the canvas in line with later decisions. The saved images were re-captured from the updated canvas on 2026-12-09 and match the changes below.

- Decision 0014 (one owner account, no team in v1): sign-in shows email and password, with wrong-password and too-many-attempts states. The recruiter sidebar has no Admin section or Team link, and the account label reads "Owner". Role headers drop the "Hiring team" line. The Team screen stays on the canvas, marked v2 only.
- Decision 0013 (provider profiles): the plan editor says the plan was drafted by the profile's AI (dev profile, Gemini free tier), and the scorecard footer names the profile and its scoring model instead of Claude.
- Product name (owner, 2026-12-09): the canvas brand reads "Screenly" instead of "AI Interviewer". The name is provisional until a domain is secured.
- Full alignment pass (owner, 2026-12-09): Screenly is both the product and the company hiring; no other company names. Sample addresses use `screenly.example` for Screenly and `example.com` for candidates. The signed-in account is "Screenly Hiring · Owner". Invites in PROTO are copied links with a fixed 7-day expiry; email invites are SCHED. Rejoin is built now and works until the interview's end time, with the recording paused. An incomplete interview shows no scores and no recommendation. Consent names Gemini, Deepgram and Google Text-to-Speech, says the interview runs on a server in India and that these services may process it outside India; the exact regions are confirmed by the T15 provider check. Closing shows the 90-day date, the contact address, and that the rating never affects the score. The Compare link is removed from the Build: now screens.
- Scores, end status and new links (owner, 2026-12-09): every interview gets a scorecard. The candidate list and scorecard show a one-word end status: Completed, Left, Dropped, Stopped, Failed or Missed. Partial interviews show scores and quotes for covered sections, "Not reached" for the rest, area and overall scores marked Partial, and no recommendation; a Failed interview without a transcript and a Missed one show "No transcript". Every candidate row has a "New link" action; a new link cancels the unused one, and after an interview it starts a new attempt whose scorecard links to earlier attempts.
