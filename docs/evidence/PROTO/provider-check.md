# Provider check: dev profile

Status: **not measured yet.** The check needs the three dev-profile keys and
consenting volunteers' test speech. The owner has put both after the interview
flow is complete. Nothing below is a measurement.

## What is ready

- `scripts/voice-check.py` runs the check and rewrites this file with the
  numbers. Its header says how to run it and what the test speech must be.
- The first candidates it will measure are in `config/providers.dev.toml`:
  Deepgram `nova-3` (`en-IN`) for speech to text, Gemini `gemini-3.1-flash-lite`
  for every live model role, and Google `en-IN-Wavenet-D` for the voice.
- The prices in that file are list prices read on 2026-12-08
  (`docs/research/2026-12-08-provider-costs-per-interview.md`).

## What the check reports

| Measure | How |
|---|---|
| Indian-English transcription | Word error rate of the real transcriber against the words that were read |
| Model probes | Median response time and failures for the talker, judge and frontier roles with the live prompts and limits |
| Estimated reply start | Minimum pause plus talker time plus time to the first audio frame. The report gives the median, 90th and 95th percentiles and the sample count. |
| Echo guard | Schedule a listening clip at `BACKCHANNEL_VOLUME` and send both its raw frames and the frames after the worker's microphone guard to STT. The report counts nonempty results and failed requests separately. |
| Cost | List-price estimate for submitted speech seconds, returned model tokens and requested speech characters. Providers may bill failed requests differently. |

## Still open until it runs

- The models and the voice are candidates, not choices. The decision record
  for the demo providers is written after the numbers exist.
- The listening clips and acknowledgement clips are placeholders. They are
  re-recorded in the chosen voice after the check.
- Whether `gemini-3.1-flash-lite` answers the one-word judge within its 8-token
  limit and 800 ms timeout is unknown. If it cannot, the judge falls back to
  "no cross-question", which is safe but loses cross-questions.
- The consent notice still says provider regions need confirmation.
- If a provider request fails, the report keeps the earlier results and shows the failed sample. Failed or silent speech stays in the transcription and reply-start sample counts.
- Echo through a real loudspeaker and microphone, and a full 15-minute call,
  belong to the real volunteer interview.
