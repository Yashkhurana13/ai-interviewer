# Screenly

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js and TypeScript web app with a Python LiveKit agent, Postgres and S3-compatible storage (decision 0006). Screens use shadcn components with the neutral theme.

## Users

- **Recruiter or hiring manager** at one organisation: sets up engineering roles, approves the interview plan, invites candidates, reads scorecards and records a decision. Uses the app at a desk, a few times a week, and wants a round-1 verdict in a few minutes instead of a 45-minute call.
- **Admin:** a recruiter who also invites recruiters and assigns them to roles.
- **Candidate:** an engineering applicant, mostly speaking Indian English, on desktop Chrome or Edge at home, often nervous. Reaches the product only through an expiring invite link, with no account. In v1 every candidate is a volunteer (decision 0005).

## Product Purpose

An AI interviewer that runs the first screening round for engineering hires, live by voice and video: technical questions from the job description, a deep-dive into the candidate's projects, and communication judged across the call. Success: a recruiter decides on a candidate in a few minutes from a scorecard whose scores agree with experienced human interviewers, and volunteer candidates say the interview felt natural.

## Positioning

Every score cites transcript quotes with timestamps, scores come from answer content only, and a human makes every decision. The interview follows a plan the recruiter approved; the server owns the interview state, so plan coverage and timing are guaranteed (decisions 0003, 0004).

## Operating Context

- Recruiter flow: v1 is an unpublished demo with one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in (owner decision, 2026-12-08); sign in, paste a job description, edit and approve the drafted plan and rubric, invite candidates by link, read the scorecard, play the recording with a synced transcript, compare candidates, record a decision.
- Candidate flow: consent, resume upload (PDF up to 10 MB), device check and a practice question, the live interview (intro, technical, project deep-dive, close), rejoin after a drop, closing.
- Interviews last 45 minutes, or about 15 in demo mode. Ordinary Indian home broadband: video degrades to audio only without ending the call.

## Capabilities and Constraints

- Desktop only; recent Chrome and Edge.
- Dates YYYY-MM-DD, 24-hour times in the user's time zone. English; occasional Hindi words are transcribed and never penalised.
- DPDP: consent before recording, 90-day default retention, deletion on request.
- Proctoring (Stage 2) and an avatar (Stage 3) come later and never affect scores.
- Out of scope: ATS integration, live coding, later rounds, non-engineering roles, mobile apps, billing, automatic rejection.

## Brand Commitments

Screenly is the provisional working name chosen by the owner on 2026-12-08, until the owner secures a domain. Neutral shadcn theme in light and dark. The owner chose the words calm, fair, precise (2026-12-06).

## Evidence on Hand

Draft design and open-source research in `docs/context/`. No real customers, testimonials or benchmarks yet; do not invent them.

## Product Principles

1. Evidence before verdict: every score shows the words that earned it.
2. A person decides; the AI recommends and never rejects.
3. Calm for the candidate: plain words, clear steps, no surprises about what is recorded.
4. Fair by design: content only, the same plan for every candidate of a role.

## Accessibility & Inclusion

WCAG 2.2 AA. Indian-English speakers; captions of the interviewer's questions; the candidate can ask for a repeat or a moment.
