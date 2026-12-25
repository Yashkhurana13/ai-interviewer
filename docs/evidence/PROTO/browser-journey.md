# The complete browser journey: evidence

Part PROTO/T20. One test, `e2e/specs/complete-journey.spec.ts`, walks decision 0010 steps 1 to 8 on the
screens, starting from an emailed booking link and a booked time.

| Step | What the test does and sees |
|---|---|
| 1 | A wrong owner password is refused. The owner signs in and writes a role. |
| 2 | They generate the draft plan, change two weights and approve version 2. |
| 3 | They add the volunteer, whose row turns to Sent. Another candidate's link has run out and is refused. |
| 4 | The volunteer opens the emailed link, books a time, reads what is recorded and agrees. |
| 5 | They upload a resume, wait with Start locked, then check their devices and answer the practice question. |
| 6 | In the call they read the interviewer's words and ask for a repeat. They drop out and come back to the same call. |
| 7 | The interviewer reports the end. The closing screen says so, and the saved transcript has both speakers with times. |
| 8 | The owner goes from the candidate list to the scorecard: scores, a quote with its time and the recommendation. |

## What is real and what is not

Real: the app, Postgres, file storage, the job endpoints and LiveKit. Stand-ins: the planner and scorer
models, the mail service, the camera and microphone, and the interviewer, which is a second browser in
the call. The booking is moved close to now in the database, because a test cannot wait an hour.

Not shown here:

- Interrupting the interviewer while it speaks. `apps/agent/tests/test_voice.py` covers what the
  interviewer keeps of a reply that was cut off, without a real voice.
- The recording. No recorder runs in the browser tests.
- A real voice, its reply times and its cost. That is PROTO/T21.

Themes, small screens and accessibility are checked in each screen's own test.

## Browsers

Every pull request runs all browser tests in desktop Chromium. The nightly run repeats them in Microsoft
Edge. The run of 2026-12-25 (GitHub run 51766915378) passed all 20 tests in both. That was before this
journey and the booking and waiting pages were merged, so Edge first runs those in the next nightly run.
