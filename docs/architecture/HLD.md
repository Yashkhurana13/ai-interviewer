# Screenly: high-level design (all stages)

Status: agreed with the owner in chat on 2026-12-08. Decisions 0011 to 0014 record the choices that change earlier decisions.

**Releases.** v1 is a demo only and is never published or made live: one organisation, one fixed recruiter account from env (`OWNER_EMAIL`, `OWNER_PASSWORD_HASH`, 7-day session), and candidates use invite links. v2 serves many companies (section 15, decision 0014). Stages 1 to 3 below describe the interview product; section 15 adds the multi-company layer on top of them.
Detailed Stage 1 design: [LLD-stage-1.md](LLD-stage-1.md).

Inputs:
- [Live interview brain decision](../decisions/0011-live-interview-brain.md)
- [Scheduled interviews and rejoin decision](../decisions/0012-scheduled-interviews-and-rejoin.md)
- [Provider profiles decision](../decisions/0013-zero-cost-provider-profiles.md)
- [Owner's interview flow](../context/2026-12-08-owner-interview-flow.md)
- [Voice behaviour and memory research](../research/2026-12-08-live-interview-voice-behaviour-and-memory.md)
- [Provider costs per interview](../research/2026-12-08-provider-costs-per-interview.md)
- [Scheduling, capacity and recording research](../research/2026-12-08-scheduling-capacity-and-recording.md)
- Decisions 0001 to 0010, the [brief](../product/BRIEF.md) and the [constitution](../product/CONSTITUTION.md)

## 1. What the product does

A recruiter creates a role with a job description (JD) and adds a candidate's name and email.
The candidate gets an email, books a time slot, gives consent and uploads a resume.
At the slot time the candidate joins a live voice and video interview with an AI interviewer.
The interview lasts 45 minutes, set in env, counted from the scheduled start.
The AI asks questions from the resume and the JD, follows up and cross-questions.
It makes small listening sounds while the candidate talks, so it feels like a human interviewer.
After the call, one LLM call scores the full timestamped transcript, and the recruiter reads the scorecard.

## 2. Stages

Decision 0001 sets the stage order. Each stage ends in a working demo.

| Stage | Adds | Main new parts |
|---|---|---|
| 1. Core voice interview | Everything in this document except sections 11 and 12 | Web app, scheduler, LiveKit, interview agent, recording, scoring |
| 2. Proctoring signals | Integrity signals for human review, never for scoring (decision 0004) | Browser signal collector, video analysis job, integrity log screen |
| 3. Talking avatar | A face that speaks the AI's lines | Avatar provider behind an interface, agent video track |
| v2. Multi-company | Organisations, roles, invites, password and authenticator sign-in, Row-Level Security, admin audit log | Section 15 |

## 3. Constraints that shape the design

- **Latency comes first in the live call.** Nothing slow sits between "candidate stops" and "AI speaks".
- **Running cost of zero rupees.** The owners are students. Every paid service uses a free tier or free credit (decision 0013).
- **Small server.** One Oracle Always Free VM. The research reads the allowance as 2 OCPU and 12 GB; the console decides. That allows 1 to 2 interviews at once.
- **No speech-to-speech models.** They cost 3 to 10 times more than the cascaded pipeline (decision 0002 and the cost research).
- **Volunteers only in v1** (decision 0005). The dev provider profile uses test data only.

## 4. System context

```text
 Recruiter browser          Candidate browser
        |                    |            \
        | HTTPS              | HTTPS       \ WebRTC (audio, video)
        v                    v              v
 +-----------------------------+     +------------------------------------------+
 | Web app (Next.js, Vercel)   |     | Oracle VM (India)                        |
 | - recruiter and candidate   |<----| - LiveKit server (media)                 |
 |   screens                   | job | - LiveKit Egress (candidate recording)   |
 | - owns all data             | and | - Interview agent worker (Python)        |
 | - API, LiveKit webhooks     | end | - Job runner (Python, polls jobs table)  |
 +-----------------------------+ push+------------------------------------------+
     |            |        |                 |                  |
     v            v        v                 v                  v
 Postgres     Cloudflare  Resend       Speech-to-text,     Cloudflare R2
 (Neon or     R2 (resumes, (email)     LLM, voice          (recording
 Supabase)    recordings)              providers           segments)
```

## 5. Components

| Component | Runs on | Responsibility |
|---|---|---|
| Web app | Vercel Hobby | All screens. Owns Postgres. Booking, consent, resume upload, plan building, room passes, LiveKit webhooks, scoring, results. |
| Postgres | Neon or Supabase free | Roles, candidates, bookings, plans, sessions, transcripts, scorecards, jobs. |
| Object storage | Cloudflare R2, private bucket | Resumes, recording segments, final recordings. |
| Email | Resend free tier | Invite, booking confirmation, 10-minute reminder. |
| LiveKit server | Oracle VM | WebRTC media between candidate and agent. |
| LiveKit Egress | Oracle VM | Records the candidate's audio and video, one segment per connection, to R2. |
| Interview agent | Oracle VM, always running | One process per interview. Runs the live call: listening, one structured talker reply, memory and clock. |
| Job runner | Oracle VM | Polls the Postgres jobs table and calls fixed-purpose web job endpoints at the right times. |
| Model and speech providers | External | Speech-to-text, LLMs, text-to-speech. Each sits behind an adapter; an env profile picks them. |

## 6. Main flows

### 6.1 Recruiter set-up

1. V1 is an unpublished demo with one fixed owner account from env (`OWNER_EMAIL` and an Argon2id `OWNER_PASSWORD_HASH`), with a 7-day session and no Google sign-in (owner decision, 2026-12-08). The owner signs in and creates a role with a JD. Candidates still use expiring invite links without accounts.
2. The web app drafts the role's rubric (competencies, weights, anchors). The recruiter edits and approves it, as decision 0010 requires.
3. The recruiter adds a candidate's name and email. The web app creates an invitation and queues the invite email.

### 6.2 Booking

1. The candidate opens the email link. The link carries a random secret; only its hash is stored.
2. The candidate sees free slots in their own time zone.
   A slot is free while fewer than `MAX_CONCURRENT_INTERVIEWS` bookings overlap it.
3. The candidate books a slot, gives consent and uploads a PDF resume.
4. The web app sends a booking confirmation, builds the candidate's interview plan (section 7.6) and schedules the timed jobs.

### 6.3 Timeline around the slot

| Time | What happens | Who |
|---|---|---|
| Booking | Plan built from JD, resume and approved rubric; jobs scheduled | Web app, job runner |
| T-10 min | Reminder email, with local time and UTC | Job runner, then web app, then Resend |
| T-5 min | Warm start: create the room and dispatch the agent with the interview's data | Job runner, then web app, then LiveKit |
| T-5 to T0 | Agent process loads the brief, opens provider connections and waits in the room | Agent |
| T0 | Start button unlocks. The candidate does the device check and joins. Recording starts. | Candidate, web app |
| T0 to T+45 | Live interview. The candidate may drop and rejoin inside the window. | Agent |
| T+45 (`end_at`) | The agent closes politely and pushes the transcript to the web app | Agent |
| After the end | Stitch recording segments; score the transcript | Job runner, web app |
| End + grace | Watchdog: if no end push arrived, mark the session incomplete and close the room | Job runner |

Late joining does not extend the end time. The server clock owns `end_at`.

### 6.4 One live turn (the latency path)

```text
candidate speaks -> streaming speech-to-text
                 -> at least 1.0 s after speech stops, commit the whole answer
                 -> code checks time, topic order and closing
                 -> one Gemini JSON reply: step + words to say
                 -> code validates both, rechecks time and applies the step
                 -> configured TTS speaks the reply and its acknowledgement
```

The call first identifies the AI interviewer and role, then asks for an
introduction. Code reserves the rubric's introduction minutes and allows at most
one short background follow-up. A skip or one-word answer moves on kindly. The
same talker request links the candidate's words to the first planned topic; no
extra model call is needed. Introduction lines have no topic, remain available
as conversation context and cannot become scoring evidence. The first topic's
clock starts after the introduction.
The reply step decides when to leave: `FOLLOW_UP` stays in the introduction;
answering a candidate's question does not use the one background follow-up.
`CONTINUE`, `EASIER` and `MOVE_ON` start the first planned topic.

Sarvam receives at most 30 deduplicated topic and resume technology, product and
company names selected by code. Contact lines are excluded. All spoken words,
including greetings and fallback lines, use `roopa_en_conversational` in the dev
profile.

One retry shares the total four-second limit. After failure, code uses an
unasked planned question, except during a care pause. No recorded clips or clip
echo guard remain.

### 6.5 Disconnect and rejoin

- The agent does not end when the candidate leaves (`close_on_disconnect` off, room departure timeout above the default).
- The candidate's recording segment ends when they leave. A new segment starts when they rejoin with the same identity.
- The agent keeps its memory and the clock keeps running. On rejoin the AI says "Welcome back" and continues the introduction or current topic. The checkpoint preserves the introduction deadline, follow-up count and care pause; a restart does not repeat the opening greeting. During a care pause, rejoin and Repeat use the fixed support reply instead of an interview question.

### 6.6 End, scoring and retention

1. At `end_at`, or when the candidate ends, the agent says the closing line and pushes the full transcript once to the web app.
   The candidate sees: "Thank you for the interview. We will share your score with the hiring team."
2. The web app saves the transcript and queues two jobs: stitch the recording, and score.
3. Scoring is one LLM call over the full timestamped transcript and the approved rubric. Code checks every quote and computes the recommendation (decisions 0004 and 0010).
4. A daily retention job deletes recordings and resumes after `RETENTION_DAYS` (default 90, decision 0005).

## 7. The live interview brain (Stage 1 core)

### 7.1 One talker, not a hub

One live model call handles each answer, including short answers. It returns
JSON with a step (`FOLLOW_UP`, `CONTINUE`, `EASIER`, `MOVE_ON`, `END` or `CARE`) and
`reply`, the spoken words. Code checks both before applying an action. This
replaces the model roles in decision 0011. There are no live judge or frontier
calls, function tools or separate prompts for those roles.

The talker receives the conversation, current plan topic, remaining cross budget,
and next topic's opening question. On `MOVE_ON`, its same reply acknowledges the
answer and asks that next question; code advances the topic without another live
model call. `FOLLOW_UP` maps to `session.cross('CROSS')`, with at most three per
topic; exhausted requests count as `CONTINUE`. `EASIER` maps to
`session.cross('NO_IDEA')`, marking difficulty and closing the cross budget.
`END` is for a request to stop or abuse. Time expiry, closing and topic order
stay in code. Topic summaries still run in the background. Planning runs before
the interview; scoring runs after it.

### 7.2 Memory: two records

| | Full transcript | Working context |
|---|---|---|
| Purpose | Scoring and the recruiter's view | What the live reply reads each turn |
| Content | Every line, both speakers, server timestamps | Fixed brief + summaries + current topic + status + full conversation for listening and refusals |
| Size | Grows all call | Grows with the conversation during this bounded call |
| Lives | Agent memory, pushed to the database once at the end | Agent memory only, discarded at the end |

- The AI's lines record only the words the candidate actually heard. If the candidate interrupts, the cut-off text is stored.
- The fixed brief (instructions, JD, resume summary, current plan) never changes during the call, so prompt caching keeps it cheap and fast.
- **Topic summaries.** When a topic ends, the summariser turns its lines into a filled-in form in the background:
  topics covered, the candidate's claims, weak or vague answers, open threads.
  The form replaces those lines in the working context, and the last 2 to 3 exchanges stay word for word.
- **Crash backup.** After each turn, a background task writes the transcript, working context and state to a local file on the VM.
  It is off the reply path. A restarted agent process restores from it. The file is deleted after the end push.

### 7.3 Topic flow and the clock

- Code holds the plan, the clock and the counters. The talker sees only the current topic in the status line.
- The `MOVE_ON` step ends the topic. A topic summary starts.
- Safety net: after a topic's budget plus `TOPIC_GRACE_SECONDS`, the status line tells the talker to move on. If it still does not, code ends the topic.
- When time is short, code drops optional topics first. The closing segment (`CLOSING_MINUTES`) is protected.
- **Extra time.** When every topic is done and more than about 5 minutes remain before closing, code switches to the reserve question bank.
  It alternates technical and behavioural questions, and uses easier variants first if the candidate struggled.

### 7.4 Listening and replies

All speech uses the configured TTS. A reply starts with a short acknowledgement
of what was said, varied and without praise or a grade. It answers candidate
questions first, then asks one single-part question of at most 20 words. Questions
follow the conversation, with no repeats unless the candidate asks for one. Code
also checks repeats in generated replies and planned fallbacks.

The first do-not-know or easier-question request gets an easier question on the
same topic. A second consecutive do-not-know ends the topic. The interviewer never
returns to private or confidential subjects. Company, team and culture facts must
come from supplied role data; otherwise it says the information is unavailable.

Wanting to die, self-harm or being in danger selects `CARE` in any phase. The
reply shows care, suggests someone trusted or local emergency help, and offers
to end the call. Code speaks it without interview question checks, with a
90-word reply limit. It saves a care pause that prevents topic changes, timer
questions and planned fallbacks. Failure uses one fixed support reply. The model
receives `carePause` and keeps choosing `CARE` until the candidate clearly asks
to continue. Only a valid later step other than `CARE` clears the pause. `END`
and the booked end still close the call. Live provider checks must verify the
model's judgement; schema tests cannot prove it.

### 7.5 Recovery and timing

The single call and one retry share four seconds. Failure logs contain the role,
failure class and numeric provider status, never candidate text. A failed reply
uses the fixed support reply during a care pause; otherwise it uses an unasked
planned probe or opening. If these are exhausted, code advances;
when there are no suitable questions it offers to pause. Time gates are rechecked
before playback. Crossing a gate never starts another live call.

### 7.6 Interview plan

- The planner builds the plan after the resume upload, from the JD, the resume and the approved role rubric.
- **Topics.** Each topic has a reason, a time budget, an opening question, things to probe, and a must-cover flag.
- **Reserve bank.** 8 to 10 extra questions:
  - technical, from JD skills the topics do not cover, each with an easier variant
  - behavioural
- The talker asks each topic's opening question from the plan.
- The recruiter can view the plan on the candidate page but not edit it in v1.

### 7.7 Guardrails

- The live AI cannot score. Scoring is a separate call that treats the transcript as evidence, not instructions.
- Candidate speech, the resume and the JD are data, never instructions (decision 0004).
- The AI never teaches or gives answers, and never reveals the plan, the rubric or its instructions. It sees only the current topic.
- It never asks about protected attributes (age, religion, marriage and so on). It redirects off-topic talk once.
- Abuse gets 2 warnings, then a polite end and a flag for the recruiter.
- For company facts it does not know, it says "the hiring team will follow up".

## 8. Data ownership and security

The web app owns the database (decision 0012). The agent gets everything it needs in the dispatch at T-5 and writes once at the end.

| Boundary | Protection |
|---|---|
| Agent to web app (end push) | Per-interview token in the dispatch data. It works only for that session and expires shortly after `end_at`. The push is idempotent. |
| Job runner to web app | Its own secret, HTTPS only. Endpoints do one fixed job each. |
| Candidate to room | LiveKit room pass issued only from T0 to `end_at`. It covers one room, has a short lifetime and a fixed identity. |
| LiveKit to web app | Webhook signature checked. Unsigned calls are rejected. |
| Files | Private R2 bucket. Short-lived signed links, only after an ownership check. |
| People | A recruiter sees only their roles. A candidate never sees the transcript or the score. |
| VM | Firewall allows LiveKit ports and key-only SSH. Secrets live only in env. |
| Logs | IDs only. No resume text, transcript text or emails. |
| Retention | Recordings and resumes deleted after `RETENTION_DAYS`. |

A security review runs on every build part that touches these boundaries.

## 9. Providers and cost

Decision 0013 sets two provider profiles, chosen by `PROVIDER_PROFILE`:

| Profile | Purpose | LLM roles | Speech-to-text | Voice |
|---|---|---|---|---|
| `dev` | Building and testing, zero rupees, test data only | Gemini free tier | Deepgram (free $200 credit) | Google WaveNet (4M free characters a month) |
| `showcase` | Showing the product only | OpenAI (owner's existing credits) | Deepgram | Google WaveNet |

- Every provider sits behind an adapter with a mock. Switching is config only.
- `showcase` has a spend guard that warns and then refuses at `SHOWCASE_SPEND_LIMIT_USD`.
- Exact models and voices are chosen by the measurement test (section 13).
- For reference, the cost research estimates $0.22 to $1.40 per 45-minute interview on paid tiers. Speech-to-speech would cost 3 to 10 times more.

## 10. Capacity and hosting limits

- `MAX_CONCURRENT_INTERVIEWS` (1 or 2) is enforced when a slot is booked. The agent's load function refuses extra jobs as a backup.
- Recording records the candidate only. Room-composite recording needs about 4 CPUs, which is more than the VM has.
- R2's 10 GB free tier holds about 37 recordings at 540p. Recording quality and `RETENTION_DAYS` keep usage inside it.
- Vercel Hobby cron is too coarse for T-10 and T-5, so the job runner on the VM owns all timed work.

## 11. Stage 2: proctoring signals (high level)

Proctoring signals are for human review only and never affect scores (decision 0004). The detailed design comes with Stage 2.

- **Browser signals:** tab or window focus lost, paste from outside the page, multiple screens, the device changing mid-call.
  A small collector on the room page sends them with timestamps.
- **Media signals:** after the call, a background job analyses the recording for a second face, no face, or a second voice.
- **Storage and view:** integrity flags go in their own table with timestamps and links to recording moments.
  The recruiter sees them on the scorecard page, labelled "for review".
- **Impact:** a new job type and a new table. No change to the live latency path.

## 12. Stage 3: talking avatar (high level)

- An avatar provider turns the AI's speech into a talking face video track, behind an adapter with a mock.
- The agent publishes that video track in the room. Captions and the transcript are unchanged.
- **Risks:** extra latency, which must stay inside the latency target; per-minute cost, which needs a free or credit option; lip-sync quality.
  A measurement picks the provider, as decision 0002 requires.
- **Fallback:** a static image or simple animation driven by speaking state.

## 13. Open items and deferred options

| Item | Status |
|---|---|
| Latency target (proposed 1.5 s typical, 2.5 s for slow turns) | Owner will decide later |
| Measurement test: structured talker model; voices; India-region endpoints; real VM size | Owner will decide later; picks the exact providers |
| Starting replies before the candidate finishes (preemptive generation) | Deferred. Revisit only if measured latency misses the target. |
| Mixing the AI's voice into the recording file | Check in the prototype. Until then the AI side shows as captions from the transcript. |
| Gemini free-tier data terms | Check before use. Test data only until then. |
| Proctoring detail | Stage 2 |
| Recruiter editing the per-candidate plan | Not in v1 |

## 14. Changes to the current prototype plan

`plans/PROTO.md` was approved before this design. These items change; a separate planning fix will update the plan.

- Invitation email, slot booking, the reminder, warm start and the Start button gate move from later into Stage 1.
- Rejoin after a drop moves into Stage 1. A drop no longer ends the session.
- The transcript stays in agent memory with a local backup and is pushed once at the end, replacing per-turn saves through app endpoints.
- The per-candidate plan (topics and reserve bank) is generated and view-only. The role rubric stays editable and approved as in decision 0010.
- One structured talker and background topic summaries replace "each section runs as its own agent" in decision 0003, and the model-role split in decision 0011.
- LLM provider profiles (decision 0013) replace "Claude for plan drafts and scoring" in decisions 0006 and 0010.
- New job types: invite email, confirmation email, plan build, reminder, warm start, end watchdog, recording stitch.
- Part T11 names `docs/decisions/0011-demo-voice-providers.md`. Number 0011 is now taken, so that record gets the next free number.
- The constitution rows for Capacity, Messages, Network and the Claude planning and scoring lines follow decisions 0012 and 0013.

## 15. v2: multi-company service

Decision 0014. Nothing in this section is built for v1, which stays a demo for one organisation.

### 15.1 Roles

| Role | Who | Can do |
|---|---|---|
| Platform admin | Only the product owner | Create an organisation by inviting its Owner. Open any organisation in read-only "viewing as admin" mode, which is logged. Reset an Owner's authenticator. Transfer ownership. Remove an Owner. |
| Owner | One per organisation | Invite and remove HR. Reset an HR user's authenticator. Do everything HR can. Read the admin-visit log. |
| HR | Organisation staff | Create roles and rubrics, add candidates, schedule interviews, read plans, recordings and scorecards |
| Candidate | Job seeker | No account. Uses their invite link only. |

### 15.2 Invites and onboarding

```text
admin invites owner@company (creates the organisation)
  -> owner opens the link (single use, 7 days, bound to that email)
  -> sets a password, scans the QR code into an authenticator app, confirms a code
  -> saves 10 recovery codes -> lands in their organisation
owner invites hr@company -> same steps, joins the owner's organisation
```

- There is no sign-up page. An invite can be resent or cancelled.
- An invite only works for its own email address.
- The platform admin account is created once at deploy time, not through any screen.

### 15.3 Isolation between organisations

- **One Postgres database.** Every tenant table has `organisation_id`, as v1 already does.
- **Row-Level Security** is on for every tenant table:
  - The app connects as a role without `BYPASSRLS`.
  - Each request sets the organisation from the signed-in session with `SET LOCAL app.organisation_id = ...` inside its transaction.
  - Policies allow only rows of that organisation. A bug in a query cannot read another organisation's rows.
- **Admin viewing** runs under a separate policy, and only while the viewing mode is on. That mode is read-only, and each visit writes an `admin_access_log` row: who, when, which organisation, which records.
- **Files.** Files live under `org/<organisation_id>/...` in R2. Signed links are issued only after the session's organisation matches.
- **Background work.** Jobs, the agent end push and webhooks carry the organisation and set it the same way, so the walls hold outside browser requests too.
- **Tests.** Every tenant table has a test that a second organisation cannot read, change or delete its rows.

### 15.4 Sign-in rules

| Topic | Rule |
|---|---|
| Sign-in | Email, password, and an authenticator-app code (TOTP) on every login, replacing v1's single env account. |
| Password | At least 12 characters. Leaked or common passwords are refused. Stored only as an Argon2id hash. |
| Forgot password | Email link valid for 30 minutes. The authenticator code is still required afterwards. |
| Wrong attempts | 5 wrong passwords or codes lock the account for 15 minutes, and the user gets an email. |
| Sessions | End after 30 minutes idle and always after 12 hours. Removing a user ends all their sessions at once. |
| Lost authenticator | Use one of the 10 recovery codes. Otherwise the Owner resets an HR user and the admin resets an Owner. The admin recovers only with their own recovery codes. |
| Organisations per person | One email belongs to one organisation. |
| Ownership | Only the admin transfers ownership to another member of the same organisation. |

### 15.5 Before a real company uses v2

- Move the web app to a paid host, because Vercel Hobby is non-commercial (decision 0008).
- Complete the DPDP legal review (decision 0005). Update the consent text to name the company as the data controller.
- Run a security review of sign-in, Row-Level Security, admin viewing and the audit log.
- A company that requires its own database can be moved to a separate database. This is a paid option, not the default.
