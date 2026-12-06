---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# V1 volunteers only

## Context
The product is the owner's own portfolio project, not built for an employer. It will collect voice, video and resumes, and India's DPDP Act applies.

## Decision
v1 is used only by volunteers (batchmates, friends, colleagues) with the owner as recruiter, not by real job candidates. It is still built to production quality: explicit consent before recording, access control, retention and deletion as designed. A formal legal review happens before any real candidate uses it.

## Consequences
- Recordings and resumes are deleted after 90 days by default (configurable); transcripts, scorecards and decisions are anonymised when the role closes.
- A deletion request removes all of a candidate's personal data except anonymised records.
- Data may be processed abroad with consent; the consent text names each provider and where it processes data.
- No ATS integration, billing or self-serve signup in v1; one organisation, seeded admin, recruiters invited by email.
