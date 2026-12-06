---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Prototype plan

## Context
The owner needs to check the complete demo task before approval of the working prototype.
Decision 0007 requires screens plus a real voice interview because a canvas cannot prove voice quality.
The demo task is: create a role, approve its plan, a volunteer takes an interview, and the owner reads the scorecard.

The [product brief](../product/BRIEF.md) supplies the record types, fields and Build: now screen list.
It also links the canvas. This checkout has no `docs/design/prototype/SCREENS.md`, so the brief supplies the screen requirements.
[PRODUCT.md](../../PRODUCT.md) and [DESIGN.md](../../DESIGN.md) supply the product goals and visual rules.

## Decision
Build the demo task in one repo with a Next.js web app, Postgres and a Python LiveKit agent.
Use real volunteer data. Claude creates a draft plan and scores the saved transcript after the call.
Store resumes and interview recordings in S3-compatible storage, as decision 0006 requires.

This record remains proposed. Owner approval of this plan also approves the roles, defaults and architecture choices in the [constitution](../product/CONSTITUTION.md).
This document change does not approve the plan or build the prototype.

### Records

Use Role, Interview plan, Candidate, Invitation, Interview session and Scorecard from the brief.
Store the approved plan, rubric, prompt and model versions with each session.
The Decision and Integrity flag record types wait for later stories.

### Build: now screens

| Person | Screen | What the demo proves |
| --- | --- | --- |
| Owner | Google sign-in | The seeded owner can enter. An account without access cannot enter. |
| Owner | Roles list | The owner can find the role after creation. |
| Owner | New role from a job description | The app creates a role and a draft plan and rubric. |
| Owner | Plan and rubric editor and approval | The owner can edit weights and approve a version before an interview. |
| Owner | Candidate list for a role | The owner can find the volunteer and the session status. |
| Owner | Invite link | The owner can create and copy an expiring link for that volunteer. |
| Owner | Scorecard with evidence quotes | Scores show answer quotes and timestamps, area scores and the recommendation. |
| Candidate | Consent | The volunteer sees the data uses and providers and gives consent before capture. |
| Candidate | Resume upload | The volunteer can submit a PDF resume, up to 10 MB. |
| Candidate | Device check and practice question | The volunteer can check microphone, camera and audio output before an unscored practice answer. |
| Candidate | Live interview room | The volunteer can speak, interrupt, request a repeat and read captions of the questions. |
| Candidate | Closing | The volunteer sees that the interview ended and how to request deletion of their data. |

Use the neutral shadcn design in light and dark themes. Include keyboard access and clear empty, error and no-permission states.

### Thin real voice loop

Run one short interview through LiveKit with real speech-to-text, a text LLM and text-to-speech, as decision 0007 requires.
The interview lasts about 15 minutes in demo mode and covers intro, technical questions, a project deep-dive and close.
Use the approved role plan and the volunteer's resume.

- Create a LiveKit room for the interview session. Use the self-hosted server and Python agent from decision 0002.
- Let the server own section order, time budgets and the interview clock, as decision 0003 requires.
- Advance state only through `get_next_question`, `save_answer`, `section_complete` and `end_interview`. Validate each call against the current session and plan.
- Allow interruptions and requests for repeats. Short backchannels, such as "mm-hm", do not stop the interviewer.
- Save the transcript with speaker labels and timestamps after each turn. Capture the recording only after consent.
- Measure time from the end of an answer to the first reply audio. Aim for about 1 second and report the measured result.
- Allow lower video quality and audio-only continuation on weak broadband. Mark an abandoned session incomplete and do not issue a complete scorecard.

The live model and speech providers need a recorded accuracy and latency check on Indian-English interview audio.
The demo recording can supply audio for that check. The full provider benchmark remains later work.

### Scorecard

After the call, score answer content from the saved transcript against the approved rubric, as decision 0004 requires.
Each competency score from 1 to 5 needs a quote and timestamp. Apply the plan weights to Technical, Projects and Communication.
The fixed rule recommends Strong yes when the weighted score is at least 4.0 and no competency is below 3, No when the weighted score is below 3.0, and Maybe otherwise (owner, 2026-12-06).
Accent, hesitation, video and integrity signals never affect scores. The owner makes the decision.

## Consequences

- External providers use small interfaces with mocks, as decision 0002 requires. Automated checks need no provider keys. The live demo needs real provider access.
- Hosting follows decision 0008. Record paid model and speech costs per session. This plan does not authorize deployment.
- Apply decision 0005 before volunteer use: consent, access controls, 90-day retention, deletion on request and anonymization when the role closes.
- Invitation email, recording playback with a synced transcript, comparison, the decision screen, team management and rejoin after a drop remain Build: later.
- Seed the owner as admin for the demo. Team account screens and recruiter email invitations remain later work.
- Proctoring and avatars remain later stages. Real job candidates require the legal review in decision 0005.
- Working prototype approval follows the build. Evidence must include the complete browser journey and a real voice call with its saved transcript.

## Demo steps
1. Sign in as the owner with Google. Create a role from the job description for "Backend Engineer (Go)".
2. Open the draft plan and rubric. Change a competency weight and approve the plan.
3. Add the volunteer to the role. Create and copy the expiring invite link.
4. Open the link as the volunteer. Read the consent notice and give consent before audio or video capture.
5. Upload a PDF resume. Complete the device check and the unscored practice question.
6. Take the 15-minute voice interview through intro, technical questions, project deep-dive and close. Interrupt once and request a repeat once.
7. Check that the closing screen confirms the end. Check that the saved transcript contains both speakers and timestamps.
8. Return to the candidate list as the owner. Open the scorecard and read the scores, evidence quotes, timestamps and recommendation.
9. Compare the first reply times and session cost with the demo notes. Record observed voice problems without a claim of a passed benchmark.
10. Attempt Google sign-in with an account without access. Check that the app refuses access to recruiter screens and volunteer data.

## Proof for the future build

The build needs an end-to-end browser check for steps 1 through 8, with fake external providers only at their boundaries.
A separate real-provider call must prove the voice loop, interruptions and saved transcript. Record measured latency and cost from that call.
Access checks must cover step 10 and expired invite links. The owner must review the rendered screens in both themes.

These are planned checks. This documentation fix does not claim that the app exists or that these checks passed.
