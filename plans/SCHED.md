# Schedule interviews by email

<n> parts · Risks: ... · New moving parts: ...

## What changes for you

- Recruiters add a candidate’s name and email to send a booking link through Resend.
- Candidates book available slots in their own time zone and receive confirmation and reminder emails.
- Candidates see a waiting screen with Start locked until their scheduled time, and recruiters can read each candidate’s interview plan.

## Why

The prototype’s copied invite links do not let candidates schedule interviews within server capacity or prepare the interviewer before the scheduled start.

## Proven by the prototype

### Signed design

https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (the canvas linked from `docs/product/BRIEF.md` `## Design`).

### Proof

Canvas-only sign-off: no working build yet, so no demo steps.

### Decisions

- Recruiters sign in with Google; candidates use expiring invite links with no account.
- Build: now covers the demo task: sign in, create a role from a job description, edit and approve the plan and rubric, create an invite link, the candidate's consent, resume, device check and practice question, live interview room and closing, then the scorecard with quoted evidence.
- Every score cites a transcript quote with a timestamp, and proctoring or delivery never sits near a score.
- Neutral shadcn theme in light and dark, with one teal accent for evidence, focus and the live state.

## Done when

1. **Booking, waiting and read-only candidate plan screens have approved designs before implementation.**
2. **Adding a candidate sends an expiring booking link through Resend.**
3. **Booking respects MAX_CONCURRENT_INTERVIEWS even for simultaneous requests and shows slots in the candidate’s time zone.**
4. **A booking sends confirmation and schedules a reminder 10 minutes before and agent dispatch 5 minutes before the interview.**
5. **Start unlocks at the scheduled time, the server refuses early entry, and late arrival does not extend the scheduled end.**
6. **Recruiters can view each candidate’s generated interview plan without editing it.**

## Risks

<!-- Each one-way step: deleting data, a destructive migration, a new vendor. -->

Risks: none

## For the builders

<!-- Everything from here down is for the agents. The owner doesn't see it when approving, and
tightening it needs no new approval. -->

### Done-when details

<!-- Under each Done-when item's number: its evidence, edge cases and the tests that prove it.
Workers and reviewers get the entries of the items they cover. An item with nothing to add has
no entry. -->

1. <Evidence, edge cases and the tests that prove item 1.>

## Tasks

<!-- One row per task. Covers: the Done-when numbers it delivers, at most three. Scope: the paths
it may change. Before writing each Scope, search the code for the files the task needs. The plan
check refuses two tasks whose Scope paths have the same prefix up to the first wildcard, unless
one waits for the other through After, directly or through another task; it names both tasks.
Paths with a segment named `tests`, `test`, `__tests__` or `spec` do not cause Scope overlaps
and can be shared without an After link. Explicit After links still apply.
When tasks need the same production file, put it in the first task's Scope with the shared names and stubs;
tasks that need them wait for that task through After and then own only their files. Keep a file
that a script can make at build time out of the repo and out of every Scope; when the repo keeps such
a file on purpose, give its change to one part that the others wait for. Tests: the
tests it adds or changes. After: the tasks it waits for. When two tasks share a function, field,
file format or command, the first task pins it: it commits the shared names and stubs plus one
test that crosses both sides, and the tasks that use it list it under After. Split tasks so each
owns its files; shared lines (command table, guide list, registry) go to one task or a small last
wiring task; After only when a task needs another task's code. The
Developer column is optional: the lead fills or changes a GitHub username here, below For the
builders, without another approval. Leave it blank for an unassigned part. Forge next uses
the caller's GitHub login; another developer may start it with a warning. Existing tables
without Developer still work. The moving-parts line stays last: "none", or each new dependency, service, datastore,
queue, background job or abstraction layer, with the Done-when item that needs it. -->

| ID | Name | What it delivers | Covers | Scope | Tests | After | User-facing | Developer |
|---|---|---|---|---|---|---|---|---|

New moving parts: none

## Notes
