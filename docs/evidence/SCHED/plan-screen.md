# The read-only plan screen: evidence

Part SCHED/T3, screen S2.

| Claim | Test |
|---|---|
| Opened from the candidate list by keyboard; waiting, building, ready, failed and not found; the building page changes by itself; reload; no control that edits; both themes, axe, 375, 390 and 768 | `e2e/specs/candidate-plan.spec.ts` |
| Read by the role's members only; 401 signed out or with a candidate's cookie, 404 for an unassigned recruiter, another role or an unknown id; every write method is refused | `tests/plans/candidate-plan-access.test.ts` |

## Compared with the approved captures

- `docs/design/SCHED/S2-CandidatePlan-*.png`: the badge, meta line, note, time bar, topic cards, reserve table,
  build record and the four other states follow the captures, with the app's existing components.
- Differences, on purpose: the text says "they" and "their", because the app does not know a candidate's pronouns.
  The time bar also names the introduction and any spare time, because both are part of the booked time.
  Every reserve question has an easier version, because the plan format requires one. The failed state gives no
  time or cause: the queue keeps only that every try failed.
- Two more states: "This plan was deleted", after its retention time, and "No plan was built", when the interview
  ended first.
