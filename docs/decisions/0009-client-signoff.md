---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
customer: "Yash Khurana, owner"
approved_via: "In chat on 2026-12-06 the owner chose 'Approve the canvas', then said 'Record the client approval, then plan the first change'."
approved_on: "2026-12-06"
demo: ""
---

# Client signoff

## Context
The product is the owner's own, so the owner is the client and the sign-off person. Decision 0007 makes the first demo a canvas of every screen. The prototype plan then adds a thin real voice loop. This is a canvas-only sign-off, so it has no working build and no demo steps to prove.

## Decision
The owner approves the canvas, with every screen, state and flow and each screen's Build: now or Build: later mark, and the answers in the brief. The prototype plan is the next change.

## Consequences
- The prototype builds the Build: now screens in the canvas's look (`DESIGN.md`), plus the thin real voice loop from decision 0007.
- The Build: later screens wait for later stories: invitation email, recording with synced transcript, comparison, the decision, team management and rejoin after a drop.
- A sign-off of the working prototype, with its demo steps as Proof, comes after it is built.

## Signed design
https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (the canvas linked from `docs/product/BRIEF.md` `## Design`).

## Proof
Canvas-only sign-off: no working build yet, so no demo steps.

## Decisions
- Recruiters sign in with Google; candidates use expiring invite links with no account.
- Build: now covers the demo task: sign in, create a role from a job description, edit and approve the plan and rubric, create an invite link, the candidate's consent, resume, device check and practice question, live interview room and closing, then the scorecard with quoted evidence.
- Every score cites a transcript quote with a timestamp, and proctoring or delivery never sits near a score.
- Neutral shadcn theme in light and dark, with one teal accent for evidence, focus and the live state.

## Answers

- Sign-off person: the owner (owner, 2026-12-06)
- Demo workflow: the owner creates a role and approves its plan, a volunteer takes a 15-minute demo-mode interview, and the owner reads the evidence-backed scorecard (owner, 2026-12-06)
- Users and roles: admin and recruiter in one organisation; candidates use invite links without accounts (draft design, 2026-12-06)
- Existing systems: none; ATS integration is out of scope (draft design, 2026-12-06)
- Sign-in: Google sign-in for recruiters and admins; candidates use expiring invite links (owner, 2026-12-06)
- Phone view: desktop only (draft design, 2026-12-06)
- Personal data: personal only (voice, video, resumes) for volunteers; DPDP applies (draft design, 2026-12-06)
- Production host: free tiers only: Next.js on Vercel Hobby; LiveKit server and the Python agent on an Oracle Cloud Always Free VM in an India region; Neon or Supabase free Postgres; Cloudflare R2 free storage. Model and speech APIs are paid per use (owner, 2026-12-06)
- Data import: no (assumed)
- Email or SMS: later, when invitations are built
- Domain: later, when the first deploy story needs it
- Backups and uptime: later, when a story needs it
- Log retention: later, when a story needs it

