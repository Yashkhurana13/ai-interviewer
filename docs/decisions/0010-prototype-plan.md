---
status: proposed
confirmed_by: ""
date: 2026-12-06
stories: []
supersedes: ""
---

# Prototype plan

## Context
The owner signed off the canvas on 2026-12-06 (decision 0009). Decision 0007 says the prototype adds a thin real voice loop to the screens, because the live voice loop is the biggest risk and a canvas cannot show it. The brief (`docs/product/BRIEF.md`) holds the record types and fields, and the constitution (`docs/product/CONSTITUTION.md`) holds the Roles table, defaults and architecture choices. This approval also approves that constitution.

## Decision
Build a working prototype of the demo task in one repo: the Next.js web app with the canvas's Build: now screens on Postgres, and a Python LiveKit agent that runs one real interview through a speech-to-text, LLM and text-to-speech chain. Post-call scoring with Claude turns the saved transcript into the scorecard. Real volunteer data from the first demo: no sample-data mode.

What it builds:
- Record types from the brief: Role, Interview plan, Candidate, Invitation, Interview session and Scorecard. Decision and Integrity flag wait for later stories.
- Screens (Build: now on the canvas): Google sign-in; roles list; new role from a job description with a drafted plan; plan and rubric editor with approval; candidate list for a role; invite link; scorecard with quoted evidence; and for the candidate, consent, resume upload, device check and practice question, live interview room and closing.
- The voice loop: a LiveKit room per interview session; the agent follows the approved plan through intro, technical, project deep-dive and close; the server owns the interview state and the model moves it only by tool calls (decision 0003); barge-in works and short backchannels like "mm-hm" do not interrupt; the transcript is saved with timestamps.
- Scoring: after the call, each answer is scored 1 to 5 against its rubric with quotes and timestamps, rolled up into Technical, Projects and Communication, and a fixed rule makes the recommendation (decision 0004).

## Consequences
- Providers for speech-to-text, LLM and text-to-speech each sit behind an interface with a mock, so tests run without API keys (decision 0002). The first providers are picked for Indian-English accuracy and latency; the full benchmark is a later story.
- Hosting stays on free tiers (decision 0008). Provider calls are paid per use and their cost per interview is recorded on the session.
- The invite link is created and copied by the recruiter; invitation email, recording playback with a synced transcript, comparison, the decision, team management and rejoin after a drop are later stories.
- Recordings and resumes are kept 90 days by default, and consent is stored before recording starts (decision 0005, DPDP).
- The prototype's working sign-off comes after this build, with each demo step below as Proof and a passing test for each.

## Demo steps
1. The owner pastes the job description for "Backend Engineer (Go)", gets a drafted plan and rubric, changes a competency weight, and approves the plan.
2. The owner creates an expiring invite link for a volunteer and copies it.
3. The volunteer opens the link, gives consent, uploads a PDF resume, and passes the device check and the unscored practice question.
4. The volunteer takes a 15-minute demo-mode interview by voice: the interviewer replies within about 1 second, the volunteer interrupts once and asks for a repeat once, and the interview covers intro, technical, project deep-dive and close.
5. The owner opens the scorecard: area and competency scores, each with quoted evidence and a timestamp, and the rule-based recommendation.
6. The owner signs in with Google, and a Google account that was not invited is refused.
