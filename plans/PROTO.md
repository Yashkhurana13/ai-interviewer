# Build the working interview prototype

9 parts · Risks: permanent deletion of personal data, new vendors · New moving parts: Postgres with Prisma, S3-compatible storage, Google sign-in, LiveKit server and Python agent, speech and model providers, a daily retention job, Playwright

## What changes for you

- The owner signs in with Google, creates a role, edits and approves its interview plan, and copies an expiring volunteer invite link. (Source: decision 0010, demo steps 1 to 3, and the Build now screens signed off in decision 0009)
- A volunteer gives consent, uploads a resume, checks devices, and completes a real voice interview. (Source: decision 0010, demo steps 4 to 7, and decision 0007)
- The owner reads a scorecard with scores, transcript quotes, timestamps and a recommendation. (Source: decision 0010, demo step 8, and decision 0004)

## Why

Engineering screening calls take interviewer time, and the approved canvas cannot prove that a real interview produces useful evidence for review.

## Proven by the prototype

### Signed design

https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (the canvas linked from `docs/product/BRIEF.md` `## Design`).

### Proof

Canvas-only sign-off: no working build yet, so no demo steps.

### Decisions

- Recruiters sign in with Google; candidates use expiring invite links with no account.
- Build: now covers the demo task: sign in, create a role from a job description, edit and approve the plan and rubric, create an invite link, the candidate's consent, resume, device check and practice question, live interview room and closing, then the scorecard with quoted evidence.
- Every score cites a transcript quote with a timestamp, and proctoring or delivery never sits near a score.
- Neutral shadcn theme in light and dark, with one teal accent for evidence, focus and the live state.

## Done when

1. **The Build now screens from decision 0010 work in light and dark themes with keyboard access and clear error states.**
2. **Google sign-in restricts recruiter access, expired invite links are refused, and records persist in Postgres.**
3. **Consent precedes capture, resumes and recordings use protected storage, and retention and deletion follow the approved plan.**
4. **A real 15-minute LiveKit interview follows the approved plan, supports interruptions and repeats, and saves a timestamped transcript.**
5. **Completed calls produce content-only scores with quoted evidence and the approved recommendation rule; incomplete calls receive no complete scorecard.**
6. **Evidence includes the complete browser journey with mocked providers, a separate real voice call, measured reply latency and session cost.**

## Risks

- Permanent deletion: a daily job deletes recordings and resumes 90 days after the interview, a volunteer's deletion request removes their personal data, and closing a role anonymises its transcripts and scorecards. None of these can be undone (decision 0005).
- New vendors: a self-hosted LiveKit server, a speech-to-text and a text-to-speech provider, the Anthropic API, Google sign-in and S3-compatible storage. Provider keys are needed for the real call; tests use mocks.

## For the builders

<!-- Everything from here down is for the agents. The owner doesn't see it when approving, and
tightening it needs no new approval. -->

### Done-when details

1. Screens follow the canvas and `DESIGN.md`: shadcn neutral theme, light and dark, one teal accent, Lucide icons, weight 500 at most, the `app-baseline` skill's fixed list. Each screen has its loading, empty, error and no-permission states from the canvas. Proof: Playwright journey in both themes (part `e2e`), axe checks with no serious violations, and keyboard-only navigation of the plan editor, consent and interview room.
2. Only a seeded allowlist of Google accounts (the owner as admin) reaches recruiter pages and APIs; any other account gets the not-invited screen and a 403 from every recruiter API. A recruiter sees only roles assigned to them (constitution Roles table). Invite links are random 32-byte tokens stored hashed, expire at the chosen time, and an expired, unknown or used token shows the matching candidate state and grants no access. Records: Organisation, User, Role, InterviewPlan (versioned; approved versions immutable), Candidate, Invitation, InterviewSession, TranscriptTurn, Scorecard, CompetencyScore, Evidence. Proof: unit tests for the access rules and token checks, Prisma migration test against Postgres in CI.
3. The consent record (time, text version, both boxes) is saved before any token for audio or video is issued; the room-token endpoint refuses a session without consent. Resumes (PDF only, 10 MB at most, checked by magic bytes) and recordings go to a private bucket and are read only through short-lived signed URLs for the role's hiring team. The daily retention job deletes objects and rows past 90 days; a deletion request hard-deletes the candidate's resume, recording, transcript text and personal fields; closing a role replaces names and quotes in its sessions with placeholders. Proof: tests for consent-before-token, file checks, signed URL access, and each deletion path against a test database and a fake bucket.
4. The Python agent (LiveKit Agents) runs the cascaded chain from decision 0002. An interview controller owns section order, time budgets and the clock (decision 0003); the model advances state only through `get_next_question`, `save_answer`, `section_complete` and `end_interview`, each validated against the session and plan version. Barge-in stops speech; short backchannels ("mm-hm", "haan", "okay") under 600 ms do not. "Repeat the question" and "I need a moment" work by voice and by button. Each turn is saved with speaker, start and end times. Demo mode is 15 minutes. Weak network drops video, then continues on audio. Follow the agents skill sections "Agent shape before any code", "The turn" (speed target and holding line) and "Risk, scope, age and language" (candidate speech and resume text are data; prompt injection has no effect). Proof: pytest for every controller transition, time budget and invalid tool call; a scripted fake-provider session test; a prompt-injection test.
5. After the call, Claude scores each answer 1 to 5 against its rubric from transcript content only, with at least one quote and its timestamp per competency; area scores use the plan's weights; the recommendation is Strong yes at a weighted score of at least 4.0 with no competency below 3, No below 3.0, otherwise Maybe (decision 0010). Scoring model and prompt versions are stored. A session that ended before close gets an incomplete scorecard that lists the sections not reached and gives no recommendation. Proof: unit tests for the rule at its edges (4.0, a competency at 2.9, 3.0), a quote-must-exist-in-transcript check, and the incomplete case.
6. Playwright runs demo steps 1 to 8 and 10 with fake providers at their boundaries. A runbook script runs one real call and writes first-reply latency (median and 90th percentile, from end of answer to first audio) and the session's provider cost in USD and INR to `docs/product/demo/real-call.md`. Must prove before merge: the real-call record exists with its numbers; no claim of a passed benchmark.

## Tasks

| ID | Name | What it delivers | Covers | Scope | Tests | After | User-facing | Developer |
|---|---|---|---|---|---|---|---|---|
| foundation | Workspace, database and theme | npm workspace with `apps/web` (Next.js, TypeScript, shadcn neutral theme light and dark from `DESIGN.md`, `/health`), `apps/agent` (Python with uv), Prisma schema and first migration for every record in detail 2, shared storage and provider interfaces with fakes, the repo test command running web tests and the agent's pytest, local Postgres, MinIO and LiveKit in a compose file | 2 | `package.json`, `package-lock.json`, `forge.toml`, `docker-compose.yml`, `.env.example`, `prisma/**`, `apps/web/package.json`, `apps/web/next.config.ts`, `apps/web/tsconfig.json`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/app/health/**`, `apps/web/src/components/ui/**`, `apps/web/src/lib/db.ts`, `apps/web/src/lib/providers/**`, `apps/agent/pyproject.toml`, `apps/agent/uv.lock` | `apps/web/tests/foundation/**`, `apps/agent/tests/test_smoke.py` | | no | |
| auth-shell | Google sign-in and recruiter shell | Auth.js Google sign-in with the seeded allowlist, not-invited state, recruiter sidebar shell, theme switch, 403 and 404 pages, the role access check used by every recruiter API | 1, 2 | `apps/web/src/auth.ts`, `apps/web/src/middleware.ts`, `apps/web/src/app/(auth)/**`, `apps/web/src/app/(recruiter)/layout.tsx`, `apps/web/src/components/shell/**`, `apps/web/src/lib/access/**`, `prisma/seed.ts` | `apps/web/tests/auth/**` | foundation | yes | |
| roles-plans | Roles, plan drafting and approval | roles list and new role screens, Claude plan and rubric draft behind the provider interface, plan editor with weight check and versioned approval | 1, 2 | `apps/web/src/app/(recruiter)/roles/page.tsx`, `apps/web/src/app/(recruiter)/roles/new/**`, `apps/web/src/app/(recruiter)/roles/[roleId]/plan/**`, `apps/web/src/lib/plans/**` | `apps/web/tests/plans/**` | auth-shell | yes | |
| invites | Candidates and invite links | candidate list for a role, invite sheet creating hashed expiring tokens, copy link, duplicate state | 1, 2 | `apps/web/src/app/(recruiter)/roles/[roleId]/candidates/**`, `apps/web/src/lib/invites/**` | `apps/web/tests/invites/**` | roles-plans | yes | |
| candidate-precall | Consent, resume and device check | invite landing with expired and used states, consent record, PDF upload to the private bucket, device check and unscored practice question | 1, 3 | `apps/web/src/app/i/[token]/page.tsx`, `apps/web/src/app/i/[token]/consent/**`, `apps/web/src/app/i/[token]/resume/**`, `apps/web/src/app/i/[token]/check/**`, `apps/web/src/lib/candidate/**`, `apps/web/src/lib/storage/**` | `apps/web/tests/candidate/**` | invites | yes | |
| voice-agent | Interview controller and voice agent | LiveKit agent with the cascaded chain, interview controller and its four tools, barge-in and backchannel handling, transcript saving, latency and cost recording, egress recording after consent | 3, 4 | `apps/agent/src/**` | `apps/agent/tests/**` | foundation | no | |
| room | Live interview room and closing | room-token endpoint that requires consent, the interview room with captions, section progress, repeat, moment and end controls, weak-network state, closing with deletion request | 1, 3, 4 | `apps/web/src/app/i/[token]/room/**`, `apps/web/src/app/i/[token]/done/**`, `apps/web/src/app/api/livekit/**`, `apps/web/src/lib/livekit/**` | `apps/web/tests/room/**` | candidate-precall, voice-agent | yes | |
| scoring | Post-call scoring and scorecard | Claude scoring from the saved transcript, quote check, weighted roll-up and the recommendation rule, incomplete case, scorecard screen with evidence; retention job and role-close anonymisation | 1, 3, 5 | `apps/web/src/app/(recruiter)/roles/[roleId]/candidates/[candidateId]/scorecard/**`, `apps/web/src/lib/scoring/**`, `apps/web/src/lib/retention/**`, `apps/web/src/app/api/cron/**` | `apps/web/tests/scoring/**`, `apps/web/tests/retention/**` | invites, room | yes | |
| e2e | Demo journey and real call | Playwright journey for demo steps 1 to 8 and 10 with fake providers, in both themes; real-call runbook script and its record | 6 | `e2e/**`, `playwright.config.ts`, `scripts/real-call.ts`, `docs/product/demo/**` | `e2e/**` | scoring | no | |

New moving parts: Postgres with Prisma (item 2); S3-compatible private storage, MinIO locally and Cloudflare R2 hosted (item 3); Auth.js with Google sign-in (item 2); a self-hosted LiveKit server and the Python LiveKit Agents worker with egress recording (item 4); speech-to-text, text-to-speech and Anthropic model providers behind interfaces with fakes (items 4 and 5); a daily retention job (item 3); Playwright (item 6)

## Notes

- Round 1 answers: tasks added with scopes and order; the test command now runs both runtimes (part foundation); moving parts listed; Risks name the permanent deletions and new vendors.
- Choices: Prisma, because the repo's Dockerfile already runs `prisma migrate deploy`; Auth.js for Google sign-in; the interview controller lives in the Python agent and writes to the same Postgres, so the server, not the model, owns state (decision 0003).
- The first speech providers are picked by a short recorded check on Indian-English audio inside part voice-agent; the full provider benchmark is a later story.
