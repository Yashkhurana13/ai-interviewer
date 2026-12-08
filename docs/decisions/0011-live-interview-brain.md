---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-08
stories: []
supersedes: "0003-server-owned-interview-state"
---

# Live interview brain

## Context
The owner wants the interviewer to feel human: resume-based questions, cross-questions on the candidate's claims, and listening sounds while the candidate talks. Latency matters most in the live call. A hub or subagent design adds a model call per hop, and a single model is either fast or deep. Sending the whole transcript every turn grows cost and latency and lowers accuracy. Research: [voice behaviour and memory](../research/2026-12-08-live-interview-voice-behaviour-and-memory.md). Agreed one choice at a time with the owner on 2026-12-08.

## Decision
The live call uses fixed model roles: a fast talker, a one-word judge (CROSS, NO or NO_IDEA) and a frontier model only for cross-questions. A pre-recorded acknowledgement plays at once while the time gate and the judge run. The agent keeps two records in memory: the full timestamped transcript, used for scoring, and a working context of fixed brief plus topic summaries plus the current topic plus a status line. A topic summary is written in the background when the talker calls `end_topic()`, and code forces a topic end after its budget plus grace. The design is in [HLD](../architecture/HLD.md) section 7 and [LLD](../architecture/LLD-stage-1.md) section 6.

## Consequences
- Amends decision 0003: one talker with topic summaries replaces "each section runs as its own agent". The tools become `end_topic` and `end_interview`. The transcript stays in agent memory with a local crash-backup file, and is pushed to the web app once at the end instead of a checkpoint after each turn. Server ownership of the plan and clock is unchanged.
- At most 3 cross-questions per topic, set in env, and only for claims said but not shown. NO_IDEA ends cross-questions on that topic.
- The planner writes per-candidate topics and a reserve bank of 8 to 10 extra technical and behavioural questions, used when the plan finishes early. The recruiter can view this plan but not edit it in v1. The role rubric stays editable and approved as decision 0010 says.
- Mid-answer listening clips are required. An echo test tunes them, and an env flag can turn them off.
- The agent stays in Python. Go or Rust only if a measurement shows a code hotspot.
- Deferred, not rejected: preemptive generation, and running judge, talker and frontier together. Revisit only if the measured latency misses the target. The latency target and the model choice wait for the owner's later decision and the measurement test.

## Changes to earlier decisions

This decision replaces these parts of [decision 0003](0003-server-owned-interview-state.md):

- One talker with topic summaries replaces one agent per section.
- `end_topic` and `end_interview` replace the earlier set of tools.
- Agent memory and a local crash backup replace database checkpoints after each turn. The agent sends the transcript at the end.

These changes also replace the tools and transcript checkpoints in the thin voice loop of [decision 0010](0010-prototype-plan.md).
Code still owns the plan, time budgets and clock. All other rules in those decisions remain in force.
