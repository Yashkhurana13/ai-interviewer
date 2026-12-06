---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Free hosting

## Context
The owner wants zero hosting cost. Forge's default host, Mainline, is a company platform. The live voice part needs a server that accepts WebRTC traffic (UDP), so it cannot run on a serverless host alone.

## Decision
Host on free tiers: the Next.js app on Vercel Hobby; the LiveKit server and Python agent on an Oracle Cloud Always Free VM in an India region (Mumbai or Hyderabad); Postgres on the Neon or Supabase free tier; recordings and resumes on Cloudflare R2's free tier. Model and speech API usage is paid per use or uses starter credits.

## Consequences
- Self-hosted LiveKit, as decision 0002 says; LiveKit Cloud's free tier is the fallback if the VM is a problem.
- Oracle sign-up needs a card for verification and may reclaim idle instances.
- R2's free storage (about 10 GB) limits how many recorded video interviews can be kept; lower video quality and the 90-day deletion matter.
- Vercel Hobby is for non-commercial use; moving to real candidates or charging means revisiting hosting.
