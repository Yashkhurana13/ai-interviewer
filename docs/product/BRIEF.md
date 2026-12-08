# Screenly product brief

Keep this under one page. It says what the product is and why; stories say how.

## Summary

Screenly is the provisional working name chosen by the owner on 2026-12-08, until the owner secures a domain.

An AI interviewer that runs the first screening round for engineering hires, live by voice and
video: technical questions from the job description, a deep-dive into projects on the
candidate's resume, and communication judged across the call. It answers the problem card
"Round-1 engineering screens eat interviewer time" in `docs/product/DISCOVERY.md`: a recruiter
reads an evidence-backed scorecard in a few minutes instead of spending 45 on the call. Every
score cites transcript quotes, and a human makes every decision. Full draft design:
`docs/context/2026-12-06-ai-interviewer-design.md`.

## Users

- **Recruiter / hiring manager:** creates roles, approves interview plans, invites candidates, reviews scorecards and records the decision.
- **Admin:** a recruiter who also invites recruiters and assigns them to roles; sees all roles.
- **Candidate:** an engineering applicant, mostly speaking Indian English, on a laptop browser (desktop Chrome or Edge).

## Things it keeps track of

- **Role:** title, job description, seniority, interview length (default 45 minutes; demo mode about 15), status (draft, open, closed), hiring team.
- **Interview plan:** role, competencies with weights, topic areas, time per section, rubric (1, 3, 5 per competency), limits on what can be asked, version, status (draft, approved).
- **Candidate:** name, email, resume file, consent record.
- **Invitation:** role, candidate, unique link, expiry, status (sent, opened, completed, expired).
- **Interview session:** invitation, plan version, questions asked, transcript with timestamps, recording, hidden interviewer notes, status (scheduled, live, completed, incomplete), cost.
- **Scorecard:** session, competency scores 1 to 5 with quoted evidence, area scores (Technical, Projects, Communication), recommendation (Strong yes, Maybe, No), summary, model and prompt versions.
- **Integrity flag (Stage 2):** session, kind (tab switch, outside paste, face missing, second face, looking away, read-aloud), timestamp.
- **Decision:** scorecard, recruiter, outcome (advance, reject, hold), agrees with AI (yes, no), note.

## Target outcome

A recruiter decides on a round-1 candidate in a few minutes from a scorecard whose scores agree
with experienced human interviewers, and volunteer candidates say the interview felt natural.

## Key flows

1. **Set up a role:** the recruiter pastes a job description, gets a drafted plan and rubric, edits and approves it; nothing reaches candidates before approval.
2. **Invite:** the recruiter invites candidates by email; each gets an expiring link.
3. **Take the interview:** the candidate accepts consent, uploads a resume, passes a device check and practice question, then talks with the AI through intro, technical, project deep-dive and close; they can interrupt, ask for a repeat and rejoin after a drop.
4. **Score:** after the call, each answer is scored against its rubric with quotes and timestamps, rolled up into area scores and a rule-based recommendation.
5. **Review and decide:** the recruiter reads the scorecard, plays the recording with a synced transcript, compares candidates and records a decision, agreeing or disagreeing with the AI.

## Design

Canvas: https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (every screen, state and flow, light and dark; click through in Play mode). The look is recorded in `DESIGN.md`.

- Build: now: v1 is an unpublished demo with one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in (owner decision, 2026-12-08); owner sign-in, roles, new role from a job description, plan and rubric editor and approval, candidate list, invite link, scorecard with evidence quotes; candidate consent, resume upload, device check and practice question, live interview room, closing.
- Build: later: invitation email, recording with synced transcript, comparison, the decision, team management, rejoin after a drop.

Claude design system: not made yet

## Constraints

- Real-time voice: reply starts within about 1 second; barge-in without treating "mm-hm" as an interruption.
- Works on ordinary Indian home broadband; video drops in quality, then to audio only, without ending the interview.
- Scores use answer content only; proctoring and delivery never affect them (decision 0004).
- Server owns interview state; the model advances it only by tool calls (decision 0003).
- DPDP: consent before recording, 90-day default retention for recordings and resumes, deletion on request (decision 0005).
- Every provider sits behind an interface with a mock, so tests run without API keys (decision 0002).

## Answers

- Sign-off person: the owner (owner, 2026-12-06)
- Demo workflow: the owner creates a role and approves its plan, a volunteer takes a 15-minute demo-mode interview, and the owner reads the evidence-backed scorecard (owner, 2026-12-06)
- Users and roles: admin and recruiter in one organisation; candidates use invite links without accounts (draft design, 2026-12-06)
- Existing systems: none; ATS integration is out of scope (draft design, 2026-12-06)
- Sign-in: v1 is an unpublished demo with one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in; candidates use expiring invite links without accounts (owner decision, 2026-12-08)
- Phone view: desktop only (draft design, 2026-12-06)
- Personal data: personal only (voice, video, resumes) for volunteers; DPDP applies (draft design, 2026-12-06)
- Production host: free tiers only: Next.js on Vercel Hobby; LiveKit server and the Python agent on an Oracle Cloud Always Free VM in an India region; Neon or Supabase free Postgres; Cloudflare R2 free storage. Model and speech APIs are paid per use (owner, 2026-12-06)
- Data import: no (assumed)
- Email or SMS: later, when invitations are built
- Domain: later, when the first deploy story needs it
- Backups and uptime: later, when a story needs it
- Log retention: later, when a story needs it

## Out of scope

ATS integration, a live coding round, rounds after round 1, non-engineering roles, mobile apps,
billing and self-serve signup, full Hindi-English code-switching, automatic rejection.
