# The reminder and the prepared room: evidence

Part SCHED/T4.

| Claim | Test |
|---|---|
| The reminder is sent 10 minutes before and the room opened 5 minutes before; nothing runs earlier | `tests/scheduling/timeline.test.ts` |
| One room with one call for the interviewer, carrying the saved plan and the booked start and end; the interviewer's own check accepts it | `tests/scheduling/timeline.test.ts` |
| Joining uses the prepared room and does not move the end | `tests/scheduling/timeline.test.ts` |
| A missing plan gets one more try; a LiveKit failure after it keeps the plan | `tests/scheduling/timeline.test.ts` |
| No room after consent was withdrawn or without a resume; no reminder after the start; a late one says how long is left | `tests/scheduling/timeline.test.ts` |
| The interviewer waits in silence, and the call and its first topic start when the candidate arrives | `apps/agent/tests/test_dispatch.py` |
| Nobody came: no report, and nothing stays on the interviewer's disk | `apps/agent/tests/test_dispatch.py` |

LiveKit is a real local server. The planner, the mail service, speech and the models are stand-ins.
The timeline test moves a booking close to now with the database's fixed-time trigger off, because it cannot wait an hour.

## Not done yet (needs the owner's accounts)

- A real reminder in a real inbox, and a real interviewer waiting in a prepared room. Both belong to the volunteer call.
