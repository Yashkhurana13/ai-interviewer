# Build the working interview prototype

<n> parts · Risks: ... · New moving parts: ...

## What changes for you

- The owner signs in with Google, creates a role, edits and approves its interview plan, and copies an expiring volunteer invite link.
- A volunteer gives consent, uploads a resume, checks devices, and completes a real voice interview.
- The owner reads a scorecard with scores, transcript quotes, timestamps and a recommendation.

## Why

Engineering screening calls take interviewer time, and the approved canvas cannot prove that a real interview produces useful evidence for review.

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

1. **The Build now screens from decision 0010 work in light and dark themes with keyboard access and clear error states.**
2. **Google sign-in restricts recruiter access, expired invite links are refused, and records persist in Postgres.**
3. **Consent precedes capture, resumes and recordings use protected storage, and retention and deletion follow the approved plan.**
4. **A real 15-minute LiveKit interview follows the approved plan, supports interruptions and repeats, and saves a timestamped transcript.**
5. **Completed calls produce content-only scores with quoted evidence and the approved recommendation rule; incomplete calls receive no complete scorecard.**
6. **Evidence includes the complete browser journey with mocked providers, a separate real voice call, measured reply latency and session cost.**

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
