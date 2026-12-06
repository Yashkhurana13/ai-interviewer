---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Web and data stack

## Context
The repo was set up with forge init and no starter, because the harness starters (NestJS + Prisma + Nx, or FastAPI) do not match the draft design.

## Decision
The web app (candidate interview and recruiter dashboard) is TypeScript and Next.js. The interviewer agent is a separate Python LiveKit Agents worker. Data lives in Postgres, with S3-compatible object storage for recordings and resumes. Planning and scoring use the latest Claude models; the live conversation model is chosen by measurement.

## Consequences
- Two runtimes in one repo (Node and Python), so the repo's test command and CI must cover both.
- Recruiters and admins use Google sign-in. Candidates use expiring invite links without accounts (owner, 2026-12-06). Hosting follows decision 0008. The auth library, schema and API design remain open until the first story needs them.
- The data model keeps an organisation field from day one; results are exposed through an API and a scorecard-ready webhook so later integrations are adapters.
