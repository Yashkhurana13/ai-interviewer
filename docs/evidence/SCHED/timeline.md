# The reminder and the prepared room: evidence

Part SCHED/T4.

| Claim | Test |
|---|---|
| The reminder is sent 10 minutes before and the room opened 5 minutes before; nothing runs earlier | `tests/scheduling/timeline.test.ts` |
| One room with one call for the interviewer, carrying the saved plan and the booked start and end; the real interviewer worker takes it, waits in the room and does not listen or speak | `tests/scheduling/timeline.test.ts` |
| The interviewer's own place in the room counts as ready, not LiveKit's answer. If it is missing it is called again 4 and 3 minutes before the start, then no more; joining makes a new call | `tests/scheduling/timeline.test.ts` |
| A runner that stops in the middle of a reminder or a preparation: the job is given out again, with one email and one call | `tests/scheduling/timeline.test.ts` |
| Joining uses the prepared room and does not move the end; a connection with the issued pass enters it, and the waiting interviewer starts speaking to that candidate | `tests/scheduling/timeline.test.ts` |
| A missing plan gets one more try; a LiveKit failure after it keeps the plan | `tests/scheduling/timeline.test.ts` |
| No room after consent was withdrawn or without a resume; no reminder after the start; a late one says how long is left | `tests/scheduling/timeline.test.ts` |
| The interviewer waits in silence, and the call and its first topic start when the candidate arrives | `apps/agent/tests/test_dispatch.py` |
| Nobody came: no report, and nothing stays on the interviewer's disk | `apps/agent/tests/test_dispatch.py` |

LiveKit is a real local server and the interviewer is its real worker process (`apps/agent/tests/waiting_worker.py`), so this is
also the local run with a real dispatch. The planner, the mail service, speech and the models are stand-ins.
The timeline test moves a booking close to now with the database's fixed-time trigger off, because it cannot wait an hour.

## Not done yet (needs the owner's accounts)

- A real reminder in a real inbox. The owner decided that keys and accounts come last, after the whole flow is built.
  It is done with the real volunteer call (PROTO/T21), which must not start before a reminder has arrived.
