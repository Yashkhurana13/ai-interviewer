# Waiting, joining and missing a booked interview: evidence

Part SCHED/T5.

| Claim | Test |
|---|---|
| From the invitation email a candidate books, agrees, uploads a resume and waits | `e2e/specs/scheduled-interview.spec.ts` |
| Start stays locked until the booked time, whichever address is opened, and unlocks without a reload | `e2e/specs/scheduled-interview.spec.ts` |
| The reminder's link opens the waiting page | `e2e/specs/scheduled-interview.spec.ts` |
| Three minutes late: they see the time left. Thirteen minutes late: they pass the device check and join the prepared room; no second interviewer is called, and the call closes by itself at the booked end | `e2e/specs/scheduled-interview.spec.ts` |
| The recruiter reads the plan while the candidate waits | `e2e/specs/scheduled-interview.spec.ts` |
| A plan that is still being built keeps Start locked, and the page changes by itself | `e2e/specs/scheduled-interview.spec.ts` |
| A plan that failed and a missed time are explained, with the recruiter's address and the data options | `e2e/specs/scheduled-interview.spec.ts` |
| The server refuses to open the call before the booked start, opens it at the exact start, still a millisecond before the booked end, and refuses it at that end; a length or an end sent by the browser is refused | `tests/interviews/lifecycle.test.ts`, `tests/scheduling/booking.test.ts` |
| Changing the computer's clock neither unlocks Start early nor keeps it locked at the booked time; offline the page says so and asks again when the connection is back | `e2e/specs/scheduled-interview.spec.ts` |
| A late candidate keeps the booked end | `tests/interviews/lifecycle.test.ts` |
| The interviewer gives a late joiner no extra time, also when it was already waiting in the room | `apps/agent/tests/test_lifecycle.py`, `apps/agent/tests/test_dispatch.py` |
| Nobody came by the booked end: Missed, the prepared room is closed, and no transcript or recording is expected | `tests/interviews/lifecycle.test.ts` |
| The exact start and end use a server whose clock stands still (`tests/interviews/clock-at.cjs`) | `tests/interviews/lifecycle.test.ts` |
| The link opens for one more day after the booked end | `tests/scheduling/booking.test.ts` |

The app, Postgres, storage, jobs and LiveKit are real. The camera, the microphone, the planner and the
mail service are stand-ins. The tests move a booking close to now with the database's fixed-time trigger
off, because they cannot wait an hour.

## Not done yet (needs the owner's accounts)

- A real person joining a booked interview with a real interviewer. That is the volunteer call.
