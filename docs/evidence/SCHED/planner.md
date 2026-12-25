# Building the booked candidate's plan: evidence

Part SCHED/T3. The planner itself is unchanged; this part proves it from a real booking.

| Claim | Test |
|---|---|
| No consent: no upload and no planning job. Two uploads: one job and one plan | `tests/plans/candidate-plan-access.test.ts` |
| The stored plan's topics, introduction and closing fit the booked time | `tests/plans/candidate-plan-access.test.ts` |
| Too long, incomplete or malformed plans are refused and tried again | `tests/plans/interview-plan.test.ts` |
| After the last try the state is "failed", not "building" | `tests/plans/candidate-plan-access.test.ts` |
| A later rubric edit does not change a built plan | `tests/plans/candidate-plan-access.test.ts` |

A role's length is fixed when the role is made and its approved sections must add up to it, so the booked
length and the planned length cannot differ. The planning model is a stand-in; no real resume was used.
