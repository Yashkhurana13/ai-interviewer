---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-08
stories: []
supersedes: ""
---

# Scheduled interviews and rejoin

## Context
The owner's flow ([owner flow](../context/2026-12-08-owner-interview-flow.md)) has candidates book capacity-limited slots by email, a reminder 10 minutes before, a warm start 5 minutes before, a Start button that unlocks at the slot time, and a 45-minute session counted from the scheduled start. A dropped candidate can rejoin, and the recording pauses and resumes. Decision 0010 left invitation email and rejoin for later. Research: [scheduling, capacity and recording](../research/2026-12-08-scheduling-capacity-and-recording.md). Agreed one choice at a time with the owner on 2026-12-08.

## Decision
Stage 1 includes email invitation, slot booking limited by `MAX_CONCURRENT_INTERVIEWS`, reminder and confirmation emails through Resend, a warm start, a gated Start button, a server-owned `end_at`, and rejoin. One always-running LiveKit Agents worker gets an explicit dispatch with the interview's data at T-5; there is no container per interview. A Postgres jobs table and a Python job runner on the VM run every timed job. Recording uses participant egress of the candidate only, one segment per connection, stitched after the call. The Next.js web app owns Postgres, with the security rules in [HLD](../architecture/HLD.md) section 8 and [LLD](../architecture/LLD-stage-1.md) section 10.

## Consequences
- Changes decision 0010 and the constitution's Messages, Network and Capacity defaults: invitation email and rejoin move into Stage 1, and capacity is 1 to 2 interviews at once, set in env.
- Capacity is enforced at booking with an advisory lock. The agent's load function is only a backup.
- The AI side of the recording is shown as captions from the transcript. Mixing the AI's audio into the file is checked in the prototype.
- `plans/PROTO.md` needs a planning update before its later parts are built.
- A security review runs on each build part that touches tokens, webhooks, files or personal data.
