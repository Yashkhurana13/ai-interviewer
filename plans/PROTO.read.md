---
reader: codex (gpt-6.1-sol)
read_at: 2026-12-08T23:20:15.143957+00:00
seconds: 25.229
read_hash: 232b8773033953fa45204a9c496a28f0cb44309c
round: 7
passed: yes
doc_seen: 232b8773033953fa45204a9c496a28f0cb44309c
spec_seen: e69de29bb2d1d6434b8b29ae775ad8c2e48c5391
notes_seen: fe3aba9ae501c7252772821bf7a7c83b6b41a45b
answers_seen: 6272f356c93745dfde33301ee61cf654c276c3a3
conversation: 01a25675-64b1-74c0-9106-e29f7b3d1ae8
session:
loop_choice:
loop_reason:
read_bar: narrow
---
# Cold read notes

Written by `forge read`. Under every blocking finding, write one disposition line, amend the
doc, then run `forge read <doc>` again until a round has no blocking notes. Notes marked
`Advisory:` are recorded without requiring a disposition or another round:

- `Disposition: cut` when the edit only removes or narrows plan text;
- `Disposition: defer` when the item moved to the spec's Out of scope;
- `Disposition: keep <one-line reason>` otherwise.

If a repair would add a table, column, flow, sign-in or question, defer it or ask the owner.

A finding inside What counts is cut or deferred. Keep one only when it falls outside that boundary
or is factually wrong or not worth the change, and give as the reason the Leave out line, the
missing Raise line, the cited fact that disproves it, why it is not worth the change, or the
human's `Decided:` line.

Only a genuine trade-off goes to the human, as a question with options.

## Round 1

1. Blocking: The Tasks table is empty, so the story cannot start.
   Raise: Plan gap.
   [plans/PROTO.md:83](/plans/PROTO.md:83) contains only table headings. None of the six Done-when items has a task, file scope or dependency order. The current commit has no application implementation to reuse. Builders have no assigned starting point or shared contract between the web app and Python agent.
   Case: normal use - starting the approved story.
   Gain 5, Work 3, Harm 3
   Disposition: keep the Tasks table now has nine parts with scopes, tests and order; part T1 pins the shared schema and provider interfaces.

2. Blocking: Unproven: item 4: the current test command skips the Python interview agent.
   Raise: Test.
   [forge.toml:9](/forge.toml:9) runs only `npm test`, or passes without running tests when `package.json` is absent. Decision 0006 requires checks for both runtimes. The plan assigns no update to this command and names no Python checks. A broken interview controller could therefore leave the required check green.
   Case: normal use - checking a change to interview timing or state transitions.
   Gain 4, Work 2, Harm 3
   Disposition: keep part T1 changes the test command to run the web tests and the agent's pytest; Done-when detail 4 names the controller tests.

3. Blocking: “New moving parts: none” contradicts the required implementation.
   Raise: Moving part.
   [plans/PROTO.md:86](/plans/PROTO.md:86) declares none, although items 2–6 require Postgres, protected object storage, LiveKit, Google sign-in and model and speech services. These are approved choices, but they are not installed application infrastructure in this commit. The required inventory and mapping to Done-when items are missing.
   Case: normal use - building and running the first complete interview.
   Gain 4, Work 2, Harm 2
   Disposition: keep the moving-parts line now lists each new service with the Done-when item that needs it.

4. Blocking: The Risks section omits permanent deletion required by item 3.
   Raise: Plan gap.
   [plans/PROTO.md:45](/plans/PROTO.md:45) says “Risks: none.” Item 3 incorporates the approved retention and deletion rules: recordings and resumes are deleted after 90 days, deletion requests remove personal data, and closing a role anonymizes transcripts and scorecards. These irreversible changes must appear under Risks; their omission contradicts the section’s stated purpose.
   Case: normal use - applying retention or fulfilling a volunteer’s deletion request.
   Gain 3, Work 1, Harm 4
   Disposition: keep Risks now name the 90-day deletion, deletion on request and role-close anonymisation, plus the new vendors.

## Round 2

No findings.

## Round 3

5. Blocking: Not done: item 3: the 90-day retention sweep never covers recording segments or per-candidate plans.
   Raise: Plan gap, at plans/PROTO.md:78 (T9), :81 (T12) and :87 (T19).
   - Only T9 scopes `apps/web/src/server/privacy/retention.service.ts`, and its test covers "expired files and personal text". T9 runs before recordings (T12) and the interview plan (T10) exist.
   - Neither T10 nor T12 lists `retention.service.ts` in scope or tests. T19 covers deletion requests and role close, not the sweep.
   - `docs/architecture/LLD-stage-1.md:194` says the sweep must delete "recordings, segments and resumes", and item 3 promises the same.
   - Recordings and resume-derived plans would stay in R2 and Postgres past the 90 days named in the candidate notice. No test would fail.
   Case: normal use - the daily sweep runs 90 days after a completed interview.
   Gain 4, Work 2, Harm 4
   Disposition: keep T10 and T12 now scope `retention.service.ts` and extend `retention.test.ts` for plans, recordings and segments.

6. Blocking: Not done: item 3: the crash-backup file holds the transcript, and nothing owns its deletion.
   Raise: Plan gap, at plans/PROTO.md:86 (T13) and :87 (T19).
   - The backup is a local file on the VM. `LLD-stage-1.md:302` says it is deleted after a 200 from the end push, and that leftovers over two days old are removed by the runner. T13's description and tests mention only a "backup and restore round trip".
   - T19 claims to remove "crash backups", but its scope has no `apps/agent/**` file and no web endpoint can reach the VM disk.
   - T19's test list is "database rows, files, segments, plans and jobs", with no backup case.
   - A failed end push, or a deletion request that arrives mid-call, leaves interview text on disk indefinitely. Item 3 names "live buffers".
   Case: normal use - a volunteer requests deletion, or an end push fails and the session is marked incomplete.
   Gain 4, Work 2, Harm 4
   Disposition: keep T13 now owns backup deletion after an accepted end push, on room deletion or cancellation, and the runner's two-day purge, with tests; T19 deletes the room first so the agent discards its backup.

7. Blocking: Plan gap: T21 puts a real volunteer's data through the dev profile, which is limited to test data.
   Raise: Risks bullet 1 and T21 at plans/PROTO.md:90.
   - Risks, `HLD.md:42` and decision 0013 line 19 say the dev profile uses test data only. "No real candidate data goes through the dev profile" until the Gemini free-tier terms are checked.
   - Item 6 and T21 require a real 15-minute call with a consenting volunteer on the dev profile. A volunteer's resume and answers are real personal data.
   - No task or test gates T21, or the T6 disclosure, on the terms check. A builder cannot tell whether T21 may use a real person's resume.
   - Free-tier prompts may be used for provider training.
   Case: normal use - running T21 with the first volunteer.
   Gain 3, Work 1, Harm 4
   Disposition: keep T21 and Done-when detail 6 now use a consenting team member answering as a test persona with a made-up resume, so only test data reaches the dev profile (decision 0013).

8. Advisory: Test: T11's browser test needs an agent that does not exist until T13 to T15.
   Raise: T11 Tests cell at plans/PROTO.md:83.
   - `room-entry.spec.ts` expects "joins its room and displays the first question caption". T11 builds only the web side, LiveKit dispatch and room pass.
   - The agent that speaks and sends captions arrives in T13 (mock providers, Python tests only) and T15, which come after T11.
   - Nothing says where the caption comes from, or whether the test uses a stub agent, so T11 cannot pass as written.
   - Narrow the test to joining the room, with the caption test moved to T16.
   Case: normal use - building T11.
   Gain 3, Work 1, Harm 2

9. Advisory: Plan gap: parallel parts share files with no After link.
   Raise: the After column at plans/PROTO.md:81, :83 and :86.
   - T12 and T13 both list After T11 only. T12 scopes `apps/web/src/server/interviews/**` and T13 scopes `apps/web/src/server/interviews/completion.service.ts`.
   - T12 and T15 are also unordered. T15 follows T14, then T13, then T11, and neither T12 nor T15 waits for the other. Both edit `.env.example` and `docker-compose.yml`.
   - Fix: make T13 wait for T12, or order T12 after T15.
   Case: normal use - parallel building of T12 and T13/T15.
   Gain 3, Work 1, Harm 2

## Round 4

No findings.

## Round 5

No findings.

## Round 6

10. Advisory: Split: T16 → end-push acceptance and call lifecycle.
    Raise: Plan gap.
    [plans/PROTO.md:87](/plans/PROTO.md:87) now estimates 480 lines, exceeding the roughly 400-line limit. Moving the authenticated end-push endpoint into this part combines a separate server contract with interruption, recovery, closing screens and six end states. Keep end-push acceptance as its own preceding part.
    Gain 3, Work 2, Harm 2

11. Advisory: Partial scoring has no shared rule for which competencies were reached.
    Raise: Plan gap.
    T17 at [plans/PROTO.md:88](/plans/PROTO.md:88) requires scoring only reached competencies, but T10 and T13 do not define how topics identify those competencies. The referenced planner format at [LLD-stage-1.md:315](/docs/architecture/LLD-stage-1.md:315) supplies topics without that mapping.
    If a candidate leaves after one database question, other competencies in the Technical area may remain untested. Builders have no shared rule distinguishing those competencies from the one covered; validating exact quotes alone does not establish that distinction. Pin the coverage rule before the planner, agent and scorer implement it.
    Gain 3, Work 2, Harm 3

## Round 7

No findings.
