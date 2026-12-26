# The complete browser journey: evidence

Part PROTO/T20. One test, `e2e/specs/complete-journey.spec.ts`, walks decision 0010 steps 1 to 8 on the
screens, starting from an emailed booking link and a booked time.

| Step | What the test does and sees |
|---|---|
| 1 | A wrong owner password is refused, and the roles page stays closed. The owner signs in and writes a role. |
| 2 | They generate the draft plan, change two weights and approve version 2. |
| 3 | They add the volunteer, whose row turns to Sent. A link sent eight days earlier has run out and is refused. |
| 4 | The volunteer opens the emailed link, books a time, reads what is recorded and agrees. |
| 5 | They upload a resume, wait with Start locked, then check their devices and answer the practice question. |
| 6 | In the call they read the interviewer's words and ask for a repeat. They drop out and come back to the same call, and are welcomed back. |
| 7 | They answer both topics out loud. At the booked end the interviewer closes the call and reports it. The closing screen says so, and the saved transcript has every line of both speakers with its times. |
| 8 | The owner goes from the candidate list to the scorecard: scores, a quote with its time and the recommendation. |

## What is real and what is not

Real: the app, Postgres, file storage, the job endpoints, LiveKit and the interviewer program, which takes
the call, runs the plan, hears the candidate's microphone and sends its own report. Stand-ins: the planner,
the scorer and the interviewer's models, the two speech services, the mail service, and the camera and
microphone. The speech stand-in turns each sound from the microphone into the next prepared answer.

No saved row is edited. The app's clock starts eight days behind and moves forward to the real time, so the
expired link is really old and the booked time really comes. `e2e/fixtures/clock.ts` explains how.

Not shown here:

- Interrupting the interviewer while it speaks. `apps/agent/tests/test_voice.py` covers what the
  interviewer keeps of a reply that was cut off, without a real voice.
- The recording. No recorder runs in the browser tests.
- A real voice, its reply times and its cost. That is PROTO/T21.

Themes, small screens and accessibility are checked in each screen's own test.

## Browsers

Every pull request runs all browser tests in desktop Chromium and this journey in Microsoft Edge too. The
nightly run repeats all of them in Edge. Edge is not installed on the machine this was built on, so its
first run of this journey is the pull request's own check.
