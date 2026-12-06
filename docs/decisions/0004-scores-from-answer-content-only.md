---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Scores from answer content only

## Context
The anti-goals in the draft design forbid automatic rejection, accent penalties, scores without evidence and treating integrity flags as proof. Existing projects score tone, filler words or culture fit, which penalises non-native and nervous speakers.

## Decision
Scores come only from the content of answers, scored after the call against per-question rubrics with transcript quotes and timestamps as evidence. Proctoring flags, delivery features (filler words, hesitation, accent, perceived confidence) and the video never feed any score. A human makes every hiring decision; the AI recommends.

## Consequences
- Integrity flags live in a separate log with timestamps, for human review only.
- Competency scores 1 to 5 roll up to area scores by weights in the role plan; the recommendation comes from a fixed, configurable rule (Strong yes if every area is at least 4, No if any area is at most 2, otherwise Maybe). The written summary never changes the rule's result.
- A fairness check across accents blocks release on large gaps.
- Candidate speech and resume text are data: prompt injection must have no effect, and this is tested.
