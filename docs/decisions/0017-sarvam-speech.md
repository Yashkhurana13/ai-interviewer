---
status: accepted
confirmed_by: "Yash Khurana"
date: 2027-01-01
stories: []
supersedes: ""
---

# Sarvam for speech in the dev profile

## Context
The `dev` profile in [decision 0013](0013-zero-cost-provider-profiles.md) uses Deepgram for speech to text and Google WaveNet for the voice. That needs two more accounts, and Google asks for billing details. The owner already has free Sarvam credits. Sarvam covers both jobs, supports Indian English (`en-IN`) and has an official LiveKit plugin.

## Decision
The `dev` profile uses Sarvam for speech to text and for the interviewer's voice. Gemini stays for every model role. The Deepgram and Google adapters stay in the code, and `config/providers.dev.toml` chooses between them.

## Consequences
- Changes decision 0013 for the `dev` profile's speech services only. Its other rules stay, including test data only.
- The consent notice names Sarvam, so each volunteer must accept it again.
- Sarvam may train on submitted content by default. The owner turns this off in the Sarvam account before the first call. It may process data outside India.
- Credits are limited. At list price (0.49 rupees a minute for speech to text, 2 rupees per 1,000 characters for the voice, before tax) a 15-minute interview is estimated at 15 to 20 rupees.
- Speed and accuracy with Screenly are unmeasured. The recorded provider check must run with Sarvam before we rely on it.
