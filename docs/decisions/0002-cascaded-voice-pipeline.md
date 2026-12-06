---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# Cascaded voice pipeline

## Context
The live interviewer needs barge-in, end-of-turn detection, a reply that starts within about 1 second, an auditable transcript, swappable providers and reliable tool calls. The open-source research (docs/context/2026-12-06-open-source-ai-interviewers.md) compared LiveKit Agents, Pipecat, TEN Framework and Vocode.

## Decision
Run the interviewer on LiveKit Agents (Python) with a self-hosted LiveKit WebRTC server and Egress recording to our own storage, as a cascaded speech-to-text, text LLM, text-to-speech pipeline (not speech-to-speech). Pipecat is the fallback if LiveKit's hosted-only parts block us. Speech-to-text, text-to-speech, turn detector, live LLM and avatar providers are chosen by a recorded measurement on Indian-English interview audio, each behind a small interface with a mock.

## Consequences
- A clean transcript for evidence, and tool-call control of the interview.
- Do not use TEN Framework (licence) or Vocode (dormant).
- A follow-up decision records the provider benchmark: word-error rate on Indian-English technical speech, time to first reply, cost per minute, and for the avatar lip-sync and reliability.
- The full test suite runs on mock providers with no API keys.
