---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Stage plan

## Context
The owner wants the best possible round-1 screening product, with no deadline. Three shapes were weighed in the draft design (docs/context/2026-12-06-ai-interviewer-design.md, section 6): text chat, turn-based voice, and real-time voice and video with interruptions, an avatar and proctoring. Real-time voice and video is the most realistic and the hardest to build.

## Decision
Build the real-time voice and video interviewer (option C), in three stages that each end in a working demo: 1) the core voice interview with plans, scorecards, the recruiter dashboard, consent and retention; 2) proctoring signals; 3) the talking avatar.

## Consequences
- Stage 1 alone must be a usable product: webcam is on and recorded from Stage 1, but its analysis waits for Stage 2.
- The avatar comes last because it improves the experience, not the assessment, and is the most expensive and fragile part.
- Highest cost per interview of the three options; cost per 45-minute interview is measured and reported.
