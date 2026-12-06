---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-06
stories: []
supersedes: ""
---

# First demo canvas then voice loop

## Context
Forge's standard first demo is a clickable canvas of the screens, followed by a browser-only prototype with sample data. This product's biggest risk is the live voice loop: replies within about 1 second, interruptions, and Indian-English speech-to-text. A canvas or a sample-data prototype cannot show that.

## Decision
Design every screen on a canvas first and approve it. The prototype plan then includes a thin real voice loop alongside the screens: one short interview through LiveKit with a real speech-to-text, LLM and text-to-speech chain, with the transcript saved.

## Consequences
- The voice loop is real code in the prototype, not sample data, so it needs provider keys and the free host from decision 0008.
- The demo task stays the full loop: create a role, approve its plan, a volunteer takes a 15-minute interview, the owner reads the scorecard.
- The provider benchmark can start from audio recorded in the voice-loop demo.
