# Developer guide: building PROTO

For Anusha (`Anusha-1103`) and Ayush (`ayushsingh-01`). Written on 2026-12-09.

You do not plan and you do not make decisions. Every part already says which files to change, which tests must pass and which part comes before it. Your job is to start your part, let Codex build it and pass the checks, and then send it to Yash for review. If anything needs a choice, stop and message Yash.

## Your parts

Build them in this order. Forge only lets you start a part when the parts before it are ready.

**Anusha (AI engineer): 7 parts**

| Order | Part | Needs first |
|---|---|---|
| 1 | PROTO/T3: Generate a draft rubric with the AI | T22 (Yash) |
| 2 | PROTO/T13: Interview controller and memory (Python) | T9 (Ayush) |
| 3 | PROTO/T14: Judge, talker and follow-up questions (Python) | T13 |
| 4 | PROTO/T15: Real speech, listening sounds and provider check | T14, T6 (Ayush) |
| 5 | PROTO/T10: AI interview plan for each candidate | T7 and T9 (Ayush), T13 |
| 6 | PROTO/T16: Interrupt, repeat, rejoin and close | T15, T12 (Ayush) |
| 7 | PROTO/T17: AI scoring after the call | T16 |

For T15, Yash gives you the free API keys. You run the measurements and write up the results. Yash chooses the providers.

**Ayush (full stack): 10 parts**

| Order | Part | Needs first |
|---|---|---|
| 1 | PROTO/T9: Background job runner | T22 (Yash) |
| 2 | PROTO/T4: Edit and approve the plan | T3 (Anusha) |
| 3 | PROTO/T5: Candidate list and invite | T4 |
| 4 | PROTO/T6: Consent | T5 |
| 5 | PROTO/T7: Resume upload | T6 |
| 6 | PROTO/T8: Device check and practice | T7 |
| 7 | PROTO/T11: Enter the room | T8, and T10 and T13 (Anusha) |
| 8 | PROTO/T12: Recording segments | T11 |
| 9 | PROTO/T18: Read the scorecard | T17 (Anusha) |
| 10 | PROTO/T19: Deletion requests | T18 |

Yash keeps T20 (the full browser test) and T21 (the real volunteer interview).

You both start at the same time: Anusha with T3, Ayush with T9. Each of these first parts unlocks the other person's next part.

The full description of every part is in `plans/PROTO.md` on the `story/PROTO` branch, in the `## Tasks` table. Read your part's row before you start.

## One-time setup

1. Install Node 22.12 or newer, Docker, `uv`, the GitHub CLI (`gh`) and the Codex CLI. Sign in to GitHub with `gh auth login` and to Codex with your ChatGPT account.
2. Install Forge: `uv tool install symphony-forge`. The repo pins version v1.2.57, and `forge doctor` tells you if your version is wrong.
3. Clone the repo: `gh repo clone Yashkhurana13/ai-interviewer`, then `cd ai-interviewer`.
4. Create `forge.local.toml` in the repo root. Git ignores this file, so it stays on your machine. It makes Forge build with Codex at low effort, which saves your Codex allowance:

   ```toml
   workers = "codex"
   reviews = "codex"

   [models.build.codex]
   model = "gpt-6.1-sol"
   effort = "low"

   [models.fix.codex]
   model = "gpt-6.1-sol"
   effort = "low"

   [models.design.codex]
   model = "gpt-6.1-sol"
   effort = "high"
   ```

5. Run `forge doctor` and fix anything it reports.
6. Follow the setup in `README.md` to start the local database (`docker compose up -d postgres`) and check that `npm test` runs.

## Building a part

1. Run `forge next`. It shows only your parts and tells you which one can start now.
2. Start the part, for example `forge task start PROTO/T3`.
3. Build it: `forge land PROTO/T3`. Codex writes the code and tests, and Forge runs the checks. This can take a while. Leave it running.
4. When Forge says Codex built the part and can't review it, the build is done. Run `forge next`. If it says the branch is not on GitHub yet, push it with `git push -u origin task/PROTO-T3`, using your part's number. Then message Yash: "PROTO/T3 is ready for review."
5. Yash reviews it with Claude. If the review is clean and the checks pass, Yash merges it, and you start your next part.
6. If the review asks for changes, Yash records them in Forge. Run `forge work PROTO/T3` to let Codex fix them, then message Yash again.

If your Codex allowance runs out, stop and wait for it to reset. Do not switch to a paid plan or another tool.

## Rules

- Do not change `plans/PROTO.md`, the order of the parts, or anyone else's part.
- Do not make product or technical choices. If Forge or Codex asks you to choose, or the plan is unclear, message Yash and wait.
- Never commit to `main`, and never run `gh pr merge` or use `--no-verify`. Forge's git hooks refuse these anyway.
- Never put real keys or passwords in the repo. They go only in your local `.env`.
- If you see a merge conflict, do not fix it by guessing. Message Yash.
- If Forge itself behaves strangely, for example a confusing message or a command that does nothing, copy the message and send it to Yash.

## When to message Yash

- A part is ready for review.
- Forge or Codex asks for a choice.
- A check keeps failing after two `forge work` rounds.
- You need an API key (Anusha, for T15).
- Your next part has been waiting more than a day.
