# AI Interviewer constitution

The product facts are in docs/product/BRIEF.md.

Status: draft. The owner approves the roles, defaults and architecture choices together in the
prototype plan.

## Principles
- Is it needed at all? Deleting beats fixing.
- Add work only when F x H >= 2 x C. F, for the first 1,000 users: 1 rare, 2 weekly, 3 daily. H: 1 cosmetic or the person's own data, 2 wrong information or a broken step, 3 a P0. C: 1 for 20 lines or fewer with no model call or user step, 2 for up to about 150 lines or one model call or user step, 3 for more, or a new table, job, workflow or flag.
- Choose the simplest option.
- Rules are stated, not policed.

## Defaults
- How do people sign in?: Recruiters and admins use Google sign-in. Candidates do not sign in; they use an expiring invite link.
- Can people see each other's information, or only their own?: One organisation. Admins see all roles; a recruiter sees only roles they are assigned to. Recordings and resumes are visible only to that role's hiring team.
- Who can add people and change what they can do?: The first admin is seeded; admins invite recruiters by email and assign them to roles.
- How many people will use it, and how many at the same time?: Volunteers only in v1: up to about 50 users and 3 interviews at once (assumed).
- How much information will it hold in a year (rows, files)?: Postgres plus S3-compatible storage for recordings and resumes; about 45 minutes of audio and video per interview.
- Does anything you enter today live in a spreadsheet or old system? Should we bring it in?: No import.
- Should it work with no internet (for example in the field)?: Online only. A dropped candidate can rejoin within a grace period and continue.
- What devices: phones, tablets, desktop? Which matters most?: Desktop only, recent Chrome and Edge.
- Do people need to pay in the app (one time, subscription, invoices)?: No payments.
- Should the app send messages (email, text, push, in-app)? About what?: Transactional email for invitations and recruiter invites. No text or push messages.
- Which languages and currencies, date formats, time zones?: English; occasional Hindi words are transcribed and never penalised. Dates use YYYY-MM-DD and times use 24-hour format in the user's time zone. Running costs are reported in USD and INR (assumed).
- Does it need to connect to other tools (calendar, accounting, CRM, maps, email)?: None. Results are exposed through an API and a scorecard-ready webhook.
- What happens if someone deletes something by mistake? Do you need history of who changed what?: Soft delete with a confirm step for roles and plans. Plan, prompt, model and rubric versions are stored with each interview. Candidate deletion requests are hard deletes of personal data.
- Do you need reports, charts or exports (PDF, Excel)?: Scorecards, candidate comparison per role, and an evaluation report (agreement with human raters, fairness, latency, cost per interview).
- Should the public see any part of it (a landing page, a public form)?: Only the candidate interview pages reached by invite link; everything else behind sign-in.
- Do you have a logo, colours or a style you must match?: No brand yet; shadcn neutral theme, light and dark (assumed).
- Do you need to upload files or images? How large?: Resume upload (PDF, 10 MB limit, assumed) and interview recordings to S3-compatible storage.
- Who fixes problems, and how fast must it be back up if it breaks?: The owner; no uptime promise in v1. Abandoned sessions close automatically and are marked incomplete.
- Is there a date you must launch by, and a budget for running costs per month?: No date. Hosting stays on free tiers (decision 0008); model and speech API costs per interview are measured and reported.
- Does anyone need to use it with a screen reader or have other access needs?: WCAG 2.2 AA.
- Show me an app you like. What do you like about it?: shadcn dashboard-01 style for the recruiter dashboard (assumed).

## Roles
| Record type | Role | Actions |
| --- | --- | --- |
| Role | admin | view, create, edit, delete, restore |
| Role | recruiter | view, create, edit (assigned roles only) |
| Interview plan | admin | view, create, edit, approve |
| Interview plan | recruiter | view, create, edit, approve (assigned roles only) |
| Candidate and invitation | admin | view, create, edit, delete |
| Candidate and invitation | recruiter | view, create (assigned roles only) |
| Interview session and recording | admin | view, delete |
| Interview session and recording | recruiter | view (assigned roles only) |
| Scorecard and integrity flags | admin | view |
| Scorecard and integrity flags | recruiter | view (assigned roles only) |
| Decision | admin | view, create, edit |
| Decision | recruiter | view, create, edit (assigned roles only) |
| Recruiter account | admin | view, invite, remove, assign to roles |

Candidates have no account. With a valid invite link they can give consent, upload a resume, take
their own interview and request deletion of their data.

## Growth notes
- Users and records: volunteers only in v1; real candidates only after a legal review (decision 0005).
- Heavy background work: post-call scoring by a strong model, recording egress, and scheduled retention deletion and anonymisation.
- Other systems: the app calls speech-to-text, LLM, text-to-speech and avatar providers; others may call its results API and receive a scorecard-ready webhook.
- Where the data stays: processing abroad is allowed with consent; prefer India or nearby regions for latency.
- Parts that can become their own product: the provider benchmark harness and the simulated-candidate evaluation suite.

## Agent tasks
- None

## Architecture choices
- Real-time voice and video interviewer, built in three stages: core, proctoring, avatar: the best product with each stage demoable (decision 0001).
- LiveKit Agents (Python) on a self-hosted LiveKit server, cascaded speech-to-text, text LLM, text-to-speech; Pipecat as fallback: auditable transcripts and reliable tool calls (decision 0002).
- Providers chosen by recorded measurement, each behind an interface with a mock: Indian-English accuracy and latency decide, and tests need no keys (decision 0002).
- Server-owned interview state, advanced only by tool calls through an interview controller: guaranteed plan coverage and timing (decision 0003).
- Scores from answer content only, with quoted evidence; a fixed rule makes the recommendation: trustworthy, fair scores (decision 0004).
- Next.js and TypeScript web app, Postgres, S3-compatible storage; Claude for planning and scoring: matches the draft design; no Forge starter (decision 0006).
- Hosting on free tiers: Vercel Hobby for the web app, an Oracle Cloud Always Free VM in India for the LiveKit server and agent, Neon or Supabase Postgres, Cloudflare R2: zero hosting cost and low latency for Indian candidates (decision 0008).
- Google sign-in for recruiters and admins: no passwords to store (owner's answer, 2026-12-06).
- Auth library, schema and API design: decided in the first story that needs each.
