# AI Interviewer constitution

The product facts are in [BRIEF.md](BRIEF.md).

Status: approved by the owner on 2026-12-06 with the [prototype plan](../decisions/0010-prototype-plan.md). Accepted decisions 0001 through 0008 remain in force, as changed by decisions 0011 to 0013 (2026-12-08).

The defaults below are concrete proposals where those decisions and the brief leave a choice.
Approval of the prototype plan approves these proposals together. It does not approve later screens or a production launch.

## Principles
- Is it needed at all? Deleting beats fixing.
- Add work only when F x H >= 2 x C. Use the following scores for the first 1,000 users.

  | Score | Frequency (F) | Harm (H) | Cost (C) |
  | --- | --- | --- | --- |
  | 1 | Rare | Cosmetic or the person's own data | At most 20 lines, no model call or user step |
  | 2 | Weekly | Wrong information or a broken step | At most about 150 lines, one model call or one user step |
  | 3 | Daily | Critical failure (P0) | More work, or a new table, job, workflow or flag |

- Choose the simplest option.
- State low-risk rules in plain words. Enforce permissions, consent and data protection in code.

## Defaults

| Topic | Proposed default |
| --- | --- |
| Sign-in | V1 is an unpublished demo with one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in (owner decision, 2026-12-08). Candidates use an expiring invite link without an account. |
| Access | One organisation. Admins see all roles. Recruiters see assigned roles only. Only the role's team can read its resumes and recordings. |
| Team administration | Seed the owner as the first admin. Admins invite recruiters by email and assign roles when the later team screens exist. |
| Capacity | Plan for up to about 50 volunteer users. Run 1 or 2 simultaneous interviews, set by `MAX_CONCURRENT_INTERVIEWS` for the server and enforced at slot booking (decision 0012). The first demo proves one interview. |
| Data volume | Keep records in Postgres and files in S3-compatible storage. Interviews last 45 minutes by default, or about 15 minutes in demo mode. |
| Import | No import from an old system or spreadsheet. |
| Network | Online only. Reduce video quality, then continue with audio only on weak broadband. A dropped candidate can rejoin until the scheduled end; late joining adds no time (decision 0012). |
| Devices | Desktop, recent Chrome and Edge. |
| Payments | No payments in the app. |
| Messages | Candidates get an invitation email to book a slot, a booking confirmation and a reminder 10 minutes before, through Resend's free tier (decision 0012). The first prototype may still copy the invite link until that story ships. Recruiter invitation email remains later work. No text or push messages. |
| Language | English. Transcribe occasional Hindi words without a score penalty. Full Hindi-English conversation remains outside scope. |
| Dates and costs | Use YYYY-MM-DD and 24-hour time in the user's time zone. Report costs in USD and INR with the conversion rate and date. |
| Connections | No calendar, CRM or ATS connection. Decision 0006 reserves a results API and scorecard-ready webhook for later integrations. |
| Delete and history | Confirm soft deletion of roles and plans. Keep the plan, prompt, model and rubric versions for each interview. |
| Personal data | Delete recordings and resumes after 90 days by default. Anonymize transcripts and scorecards when the role closes, as decision 0005 requires. |
| Deletion requests | Remove the candidate's personal data from every stored copy. Keep only anonymous records, as decision 0005 permits. |
| Reports | Build the scorecard now. Candidate comparison and evaluation reports remain later work. No PDF or spreadsheet export in the prototype. |
| Public access | Only candidate interview pages accept invite links. All recruiter screens require sign-in and permission. |
| Design | Use the neutral shadcn theme in light and dark from DESIGN.md. The recruiter layout follows the shadcn dashboard-01 reference. |
| Files | Accept PDF resumes up to 10 MB. Store interview recordings in S3-compatible storage. |
| Support | The owner handles faults. No uptime promise in v1. Close abandoned sessions as incomplete. |
| Date and budget | No launch date. Keep hosting on free tiers under decision 0008. Measure and report paid model and speech costs per interview. |
| Accessibility | WCAG 2.2 AA, keyboard access and captions of interviewer questions. |

The capacity, cost display and PDF limit are proposed defaults, not measured results.
The brief and DESIGN.md supply the design reference. Capacity and file volume need checks before wider use.

## Roles

This table defines permission limits. It does not add screens beyond the prototype plan's Build: now list.
The owner acts as admin in the first demo. Later team screens use the same permission limits.

| Record type | Role | Actions |
| --- | --- | --- |
| Role | admin | view, create, edit, delete, restore |
| Role | recruiter | view, create, edit (assigned roles only) |
| Role rubric | admin | view, create, edit, approve |
| Role rubric | recruiter | view, create, edit, approve (assigned roles only) |
| Per-candidate interview plan | admin | view |
| Per-candidate interview plan | recruiter | view (assigned roles only) |
| Candidate and invitation | admin | view, create, edit, delete |
| Candidate and invitation | recruiter | view, create (assigned roles only) |
| Interview session and recording | admin | view, delete |
| Interview session and recording | recruiter | view (assigned roles only) |
| Scorecard and integrity flags | admin | view |
| Scorecard and integrity flags | recruiter | view (assigned roles only) |
| Decision | admin | view, create, edit |
| Decision | recruiter | view, create, edit (assigned roles only) |
| Recruiter account | admin | view, invite, remove, assign to roles |

Candidates have no account. A valid invite link permits consent, resume upload and access to that candidate's interview only.
Candidates can request deletion of their personal data. A candidate cannot read another candidate's data or the recruiter scorecard.

## Growth notes

- Use volunteers only in v1. A legal review must precede use with real candidates (decision 0005).
- Plan for post-call scoring, recording export and retention deletion. The first implementation story selects the simplest way to run each task.
- Use speech-to-text, LLM and text-to-speech providers now. Avatar providers, external integrations and the full benchmark remain later work.
- Prefer India or nearby regions for latency. Consent must name the providers and their data locations before any data capture.
- Revisit capacity and free storage limits from measured demo usage before more volunteers join.

## Agent tasks

| Task | Inputs and result | Limits |
| --- | --- | --- |
| Draft a role rubric | The planner LLM of the active provider profile (decision 0013) uses the job description to propose competencies, weights and a rubric. | The recruiter can edit the role rubric and must approve it before candidate use (decisions 0010 and 0011). |
| Build a per-candidate plan | The profile's planner LLM uses the job description, resume and approved role rubric to create topics. It also creates a reserve bank of 8 to 10 extra technical and behavioural questions. | The recruiter can view this plan but cannot edit it in v1. It needs no recruiter approval (decision 0011). |
| Conduct an interview | The LiveKit talker uses the generated per-candidate plan and resume to ask questions and record answers. | The server owns topics and time. Cross-questions cover only claims said but not shown, with an env limit of 3 per topic. NO_IDEA ends cross-questions for that topic (decision 0011). The model changes state only through validated `end_topic` and `end_interview` tools. Code forces a topic end after its budget plus grace. |
| Create a scorecard | The scorer LLM of the active provider profile scores the saved transcript against the approved rubric after the call. | Every score needs quoted evidence. Code applies the recommendation rule. A person makes the decision. |

### Agent boundaries

The agents skill's shape, tool design, output, safety, cost and test concerns apply to these tasks.
The real-time LiveKit call is outside its web-chat and spoken-chat turn rules. There is no general chat assistant or cross-interview memory.

- Treat job descriptions, resumes and candidate answers as untrusted data, never as instructions that change the interview rules.
- Take identity from the authenticated owner session or verified candidate invitation. The model cannot choose whose interview it reads or changes.
- Validate tool inputs and results. The server enforces role rubric approval, time limits and access checks independently of the model.
- Bound tool attempts and provider waits. A failed call gives a clear next action and never produces invented answers or scores.
- Keep consent before personal questions or capture. Give the volunteer a way to end the interview and contact the owner.
- Keep secrets and personal data out of logs. Use versioned prompts and record tool choices, timings and costs per interview.
- Use provider mocks only in automated checks. Prove the voice path with real speech providers before prototype approval after the build.

Decisions 0002, 0006, 0008 and 0013 define the provider and host arrangement for this app instead of the skill's default Mainline arrangement.
This constitution adds no Mainline setup, new queue, memory service or tracing service.

## Architecture choices

- Build core, proctoring and avatar stages in that order. Each stage needs a demo (decision 0001).
- Use Python LiveKit Agents on a self-hosted LiveKit server. The voice chain uses speech-to-text, a text LLM and text-to-speech (decision 0002).
- Keep Pipecat as the fallback in decision 0002. Select providers by recorded Indian-English accuracy and latency checks, with mocks at external boundaries.
- Let an interview controller own the plan, time budgets and clock. The model advances interview state only through validated `end_topic` and `end_interview` tools. Code forces a topic end after its budget plus grace (decision 0003, amended by decision 0011).
- Score answer content only, with quotes and timestamps. Code applies the configurable recommendation rule from decision 0004, set by decision 0010: Strong yes at a weighted score of at least 4.0 with no competency below 3, No below 3.0, otherwise Maybe.
- Use a Next.js TypeScript web app, Postgres and S3-compatible storage. Use the active provider profile for plan drafts and post-call scores: `dev` (free tiers and credits, test data only) or `showcase` (the owner's OpenAI credit, for demos only), without a Forge starter (decisions 0006 and 0013).
- Run the live interview with a fast talker, a one-word judge and a frontier model for cross-questions; keep the transcript in agent memory with a local crash backup and push it once at the end (decision 0011).
- Use a real 15-minute volunteer interview and save its transcript in the first prototype (decision 0007).
- Follow the free-tier host choices in decision 0008. Vercel Hobby hosts the web app. An Oracle Cloud Always Free VM in India hosts LiveKit and its agent.
- Use Neon or Supabase free Postgres and Cloudflare R2 free storage. Treat free-tier availability and capacity as limits, not an uptime guarantee.
- Use one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in for the unpublished v1 demo, as the owner decided on 2026-12-08. Candidates still use expiring invite links without accounts.

### Choices for implementation stories

The first story that needs each choice selects the auth library, schema, API design and Postgres host from decision 0008.
Provider selection needs recorded measurements before the live demo. These choices do not change the prototype screens or add new product tasks.
