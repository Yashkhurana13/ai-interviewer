---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Server owned interview state

## Context
Existing open-source interviewers let the LLM move the interview forward with free-text markers, so plan coverage and timing are not guaranteed (research doc, Common mistakes).

## Decision
The server owns interview state. The live model advances the interview only through tool calls (get_next_question, save_answer, section_complete, end_interview). An interview controller holds the plan, per-section time budgets and the overall clock, and forces the next section when time runs out.

## Consequences
- Each section runs as its own agent with its own instructions; history carries across sections.
- Follow-ups are budgeted per question and per interview, and go where evidence is thin.
- Every question choice, follow-up decision and section change is logged with its inputs, so a run can be replayed against a golden trace.
- A transcript checkpoint after each turn lets a dropped candidate rejoin where they left off.
