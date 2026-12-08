---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-08
stories: []
supersedes: "0006-web-and-data-stack"
---

# Zero cost provider profiles

## Context
The owners are students with no budget for running costs. Claude has no free tier. Gemini has a free tier, Deepgram gives a $200 credit, and Google text-to-speech gives 4 million free WaveNet characters a month. The owner has $100 of OpenAI credit and wants it used only for showcasing the product. Research: [provider costs per interview](../research/2026-12-08-provider-costs-per-interview.md).

## Decision
Every speech-to-text, LLM and text-to-speech provider sits behind an adapter, and `PROVIDER_PROFILE` selects a profile. The `dev` profile costs nothing: Gemini free tier for every LLM role, Deepgram credit for speech-to-text, and Google WaveNet for voice. Dev uses test data only. The `showcase` profile uses the owner's OpenAI credit for the LLM roles and is used only to show the product, with a spend guard at `SHOWCASE_SPEND_LIMIT_USD`.

## Consequences
- Changes decisions 0006 and 0010 and the constitution: "Claude for plan drafts and post-call scores" becomes "the profile's LLM". The scoring rules in decisions 0004 and 0010 are unchanged.
- The Gemini free-tier data terms must be checked before use. Until then, no real candidate data goes through the dev profile.
- The exact models and voices in each profile come from the measurement test, which the owner will schedule later.
- Usage and cost are recorded per session and role, which feeds the spend guard and the cost report.

## Changes to earlier decisions

The profile's LLM replaces the fixed Claude choice for plan drafts and post-call scores in these records:

- [Decision 0006](0006-web-and-data-stack.md), Decision section.
- [Decision 0010](0010-prototype-plan.md), Decision section.
- [Constitution](../product/CONSTITUTION.md), Agent tasks and Architecture choices sections.

Free allowances and the owner's credit replace the paid-use option in [decision 0008](0008-free-hosting.md).
The host choices remain the same. Credit and free quotas limit use, so the profiles do not promise unlimited free service.
All other rules in those records remain in force. These include rubric approval, evidence quotes and the recommendation rule.
