# Live interview voice behaviour and memory: LiveKit Agents vs Pipecat

Date: 2026-12-08. Versions checked: LiveKit Agents `livekit-agents@1.9.1` (2 Dec) and Pipecat `v1.18.0` (5 Dec) ([LiveKit releases](https://github.com/livekit/agents/releases), [Pipecat releases](https://github.com/pipecat-ai/pipecat/releases)).
Sources are primary: vendor docs, GitHub source, vendor blogs and guides. Anything not confirmed is marked **unverified**.

## Summary

- **Agent backchannels while the candidate talks ("mm-hm")**: neither framework has this in core.
  - Pipecat lists a community extension, `pipecat-backchannel`. It plays cached "mhm/yeah" clips during clause-complete pauses, takes no turn, and adds nothing to the LLM context. It is English-only and not officially supported.
  - LiveKit has no equivalent. The building block is `BackgroundAudioPlayer.play()`, which plays audio on a separate track outside the speech/turn pipeline.
- **Thinking fillers before a reply**:
  - LiveKit: `BackgroundAudioPlayer(thinking_sound=...)` plays automatically while the agent is in the "thinking" state. The docs also show a "fast pre-response" pattern: a small LLM produces a short phrase, sent with `session.say(..., add_to_chat_ctx=False)`. There are also pre-synthesized hold messages and `FlushSentinel` early flushes in `llm_node`.
  - Pipecat: no built-in thinking sound. `SoundfileMixer` can play ambient or looped audio.
- **Candidate backchannels ("haan", "okay") must not stop the agent**:
  - LiveKit's adaptive interruption model is built for this. On a self-hosted agent you must set it explicitly, and it calls LiveKit Inference with Cloud credentials, metered against a monthly allowance.
  - Pipecat offers `MinWordsUserTurnStartStrategy` (word-count gate) or the Krisp VIVA interruption-prediction strategy (needs the Krisp SDK).
  - Both frameworks resume after a false interruption (LiveKit: `resume_false_interruption=True`, 2.0 s timeout).
- **Turn detection**:
  - LiveKit's default is the multimodal `TurnDetector`, which covers 14 languages including Hindi. Self-hosted agents use the local `v1-mini`; `v1` runs on LiveKit Inference.
  - Pipecat's default stop strategy is Smart Turn v3. It is audio-only, about 8M parameters, covers 23 languages including Hindi, is BSD-2 licensed, and takes about 10–100 ms on CPU.
- **Memory**:
  - LiveKit has no automatic compaction in the main session. `ChatContext.truncate()` exists, summarization is done manually (docs recipe, private `_summarize`), and `TaskGroup` summarizes on completion.
  - Pipecat has opt-in auto-summarization (`enable_auto_context_summarization`, triggers at 8k estimated tokens or 20 messages; runs in the background; can use a cheaper LLM).
  - Both store only the text the user actually heard when the agent is interrupted (Pipecat documents this explicitly; for LiveKit it is **unverified**).
- **Reconnect**: LiveKit closes the session on a browser refresh by default (`close_on_disconnect=True`, and a refresh counts as `CLIENT_INITIATED`). To survive a refresh, set `close_on_disconnect=False`, set a room `departure_timeout` longer than 20 s, and reuse the participant identity. Across processes, persist state yourself; `ChatContext.to_dict()`/`from_dict()` exist.
- **Latency**: Pipecat's guide gives a typical cascaded voice-to-voice total of about 1.2–1.3 s, with 1,500 ms as the target. In that budget, LLM time-to-first-token (TTFT) is about 650 ms, transcription plus endpointing about 300 ms, and TTS time-to-first-byte (TTFB) about 120 ms. Claude Haiku 4.5 TTFT has a median of 637 ms and P95 of 1,615 ms. LiveKit defaults: `min_delay` 0.5 s (0.3 s with the multimodal detector), `max_delay` 3.0 s (2.5 s with it), preemptive generation on.
- **Prompt caching**: Anthropic caches the prefix in the order tools → system → messages, with up to 4 breakpoints and a 5 min (or 1 h) TTL. Cache reads cost 0.1× base input (0.05× on Opus/Sonnet 5.5); writes cost 1.25× (5 min) or 2× (1 h). LiveKit's Anthropic plugin has `caching="ephemeral"`, which marks system, tools and the last turns. Pipecat has `enable_prompt_caching`.

## 1. Agent backchannels while the candidate is speaking

**Pipecat**
- `pipecat-backchannel` is listed in the Pipecat docs as a community extension. Daily does not test or support it. Its maintainer is maisterr (`pipecat-ai>=1.6.0,<2`, v0.3.3, BSD-2) ([Pipecat docs](https://docs.pipecat.ai/api-reference/server/extensions/pipecat-backchannel.md), [PyPI](https://pypi.org/project/pipecat-backchannel/)).
- Mechanism:
  - A second VAD and a second turn analyzer run alongside the main pipeline.
  - A backchannel fires only on a pause the turn model judges *incomplete*. Word-search pauses and finished questions get silence.
  - Clips are recorded once through the bot's own TTS and cached in `.clip_cache/`, so the voice matches the bot.
  - Clips are grouped by function: continuer, agreement, hesitation, surprise ([PyPI](https://pypi.org/project/pipecat-backchannel/)).
- How it avoids side effects: it takes no turn, frames pass through unchanged, clips play at volume 0.6, below the speaker's level, and nothing enters the LLM context. Echo handling is **not documented** ([Pipecat docs](https://docs.pipecat.ai/api-reference/server/extensions/pipecat-backchannel.md)).
- Frequency defaults are the only primary-source guidance on how often to backchannel:

  | Parameter | Default |
  |---|---|
  | `min_speech_before_eligible_s` | 0.7 |
  | `cooldown_s` | 2.5 |
  | `fire_probability` | 0.8 |
  | `vad_stop_secs` | 0.2 |

  The `enabled` flag mutes it at runtime ([Pipecat docs](https://docs.pipecat.ai/api-reference/server/extensions/pipecat-backchannel.md)).
- Limitations: it reacts to pauses only, not to pitch cues during speech, and is English-only. It roughly doubles VAD and turn-model inference while the user speaks ([PyPI](https://pypi.org/project/pipecat-backchannel/)).
- Core Pipecat v1.14.0 added an RTVI `bot-output` `output_type` that can mark output as a backchannel, which is client signalling only ([releases](https://github.com/pipecat-ai/pipecat/releases)).

**LiveKit**
- There is no agent-side backchannel feature. The LiveKit docs index mentions "backchannel" only for *user* backchannels in adaptive interruption ([llms.txt](https://docs.livekit.io/agents/llms.txt)).
- Building block: `BackgroundAudioPlayer.play(audio, loop=False)` returns a `PlayHandle`, which you can await or `stop()`. Python supports `fade_in`/`fade_out`. `AudioConfig` takes `volume` and `probability`, and probabilities summing below 1 allow silence. The audio "is played on a separate audio track" ([background audio](https://docs.livekit.io/agents/multimodality/audio/background-audio.md)).
  - Because it bypasses `say()` and the speech queue, it should not create a speech handle, a transcript, or a chat item. Whether it affects agent state or interruption logic is **not documented; unverified**.
- `session.say(audio=...)` with no `text` adds nothing to the transcript or chat context ([say docs](https://docs.livekit.io/agents/build/audio/)). However, `say()` is agent speech in the turn system, so it is unsuitable mid-user-turn (**unverified** how it is scheduled while the user is speaking).
- Echo: the browser LiveKit client exposes `echoCancellation`, `noiseSuppression`, `autoGainControl` and the experimental `voiceIsolation` capture options ([AudioCaptureOptions](https://docs.livekit.io/reference/client-sdk-js/interfaces/AudioCaptureOptions.html)). Whether browser echo cancellation removes a second remote track as well as the main one is **unverified**; test it.

## 2. Thinking fillers before the reply

**LiveKit**
- `BackgroundAudioPlayer(thinking_sound=...)` plays while the agent is in the "thinking" state and stops when the state changes. `ambient_sound` loops for the whole session ([background audio](https://docs.livekit.io/agents/multimodality/audio/background-audio.md), [Python reference](https://docs.livekit.io/reference/python/livekit/agents/voice/background_audio.html)).
  - Built-in clips: `OFFICE_AMBIENCE`, `KEYBOARD_TYPING`, `KEYBOARD_TYPING2`. Any file (MP3, WAV, …) or frame iterator also works.
  - A list of `AudioConfig` with probabilities avoids repetition.
- Fast pre-response: override `on_user_turn_completed`, have a small or fast LLM produce a short phrase, and call `session.say(...)` without awaiting it, with `add_to_chat_ctx=False` ([pipeline nodes](https://docs.livekit.io/agents/build/nodes.md)).
- Tool-call filler: in `llm_node`, when the model emits only a tool call, yield a phrase plus `FlushSentinel()` so it is spoken while the tool runs ([pipeline nodes](https://docs.livekit.io/agents/build/nodes.md)).
- Pre-synthesized and cached phrases:
  - Load phrases with `audio_frames_from_file(...)`, or cache `tts.synthesize()` frames by text, then pass them as `say(text, audio=...)`.
  - For hold messages inside a tool, call `say()` without awaiting it and `interrupt()` the handle when the tool returns ([audio customization](https://docs.livekit.io/agents/multimodality/audio/customization.md)).
- Preemptive generation is on by default. It starts the LLM when the final transcript arrives, before end-of-turn is confirmed. `preemptive_tts` defaults to `False`, because enabling it saves more time but wastes TTS on cancelled turns. Utterances longer than `max_speech_duration` (10 s) skip it, and `max_retries` is 3. The docs say it "doesn't always" reduce latency, so measure it ([tuning](https://docs.livekit.io/agents/logic/turns/tuning.md), [options](https://docs.livekit.io/reference/agents/turn-handling-options.md)).

**Pipecat**
- No documented thinking-sound feature.
- `SoundfileMixer` mixes named sound files into transport output and can switch sounds or volume at runtime. Files must be mono and already at the output sample rate ([SoundfileMixer](https://docs.pipecat.ai/api-reference/server/utilities/audio/soundfile-mixer)). On interruption, only the bot's speech is drained, not the mixer ([interruptions](https://docs.pipecat.ai/pipecat/fundamentals/interruptions.md)).
- Speculative replies: `EagerUserTurnStopStrategy` plus the v1.12 "speculation gate" ([turn strategies](https://docs.pipecat.ai/api-reference/server/utilities/turn-management/user-turn-strategies.md), [releases](https://github.com/pipecat-ai/pipecat/releases)).

## 3. Turn detection and interruptions

**LiveKit** (`turn_handling` options; [reference](https://docs.livekit.io/reference/agents/turn-handling-options.md))
- `turn_detection` defaults to `inference.TurnDetector()`. Other values: `"vad"`, `"stt"`, `"realtime_llm"`, `"manual"`.
- The multimodal detector has two variants ([turn detector](https://docs.livekit.io/agents/logic/turns/turn-detector.md)):
  - `v1` runs on LiveKit Inference; self-hosted use beyond a dev allowance is billed.
  - `v1-mini` runs locally on CPU (about 310–340 MB RAM per copy) and is free. Self-hosted `start` uses `v1-mini`.
  - Both take audio prosody plus turn length (`v1` also uses the agent's last message) and cover 14 languages including **Hindi**. Indian English is not separately mentioned.
  - The old text `MultilingualModel` (Qwen2.5-0.5B, about 50–160 ms) is deprecated, with removal in v2.0.
- Endpointing:
  - `min_delay` defaults to 0.5 s (0.3 s with the multimodal detector); `max_delay` to 3.0 s (2.5 s with it).
  - `mode="dynamic"` (Python) adapts within that range from the speaker's pause statistics, with `alpha=0.9`.
- Interruption settings:
  - `min_duration` 0.5 s and `min_words` 0 (`min_words` needs STT).
  - `false_interruption_timeout` 2.0 s and `resume_false_interruption=True`: after an interruption with no real speech, the agent resumes where it stopped.
  - `discard_audio_if_uninterruptible=True`.
  - `backchannel_boundary` defaults to `(1.0, 1.0)`.
- **Adaptive interruption** ([page](https://docs.livekit.io/agents/logic/turns/adaptive-interruption-handling.md)):
  - An acoustic model separates real barge-ins from "uh-huh/okay/right" without waiting for STT. It is intended for any language, "may perform better in English", and needs Python 1.5.0 or later.
  - Defaults to on only on LiveKit Cloud or in dev mode. **Self-hosted agents must set `interruption={"mode": "adaptive"}`**, it authenticates with the LiveKit API key and secret, and it counts against a monthly development allowance.
  - If Inference is unavailable, the session falls back to VAD.
- Troubleshooting guidance for "short acknowledgments interrupt the agent": use adaptive mode, raise `min_words`/`min_duration`, and keep the false-interruption defaults ([tuning](https://docs.livekit.io/agents/logic/turns/tuning.md)).
- Per-utterance protection: `say(..., allow_interruptions=False)`, or `context.disallow_interruptions()` inside a tool ([audio](https://docs.livekit.io/agents/multimodality/audio.md), [customization](https://docs.livekit.io/agents/multimodality/audio/customization.md)).

**Pipecat** (`UserTurnStrategies` via `LLMUserAggregatorParams`; [reference](https://docs.pipecat.ai/api-reference/server/utilities/turn-management/user-turn-strategies.md))
- Defaults:
  - Start: VAD plus transcription.
  - Stop: `TurnAnalyzerUserTurnStopStrategy(LocalSmartTurnAnalyzerV3)`.
  - VAD `stop_secs` 0.2 s, `user_turn_stop_timeout` 5.0 s.
- Smart Turn v3.2 ([repo](https://github.com/pipecat-ai/smart-turn), [overview](https://docs.pipecat.ai/api-reference/server/utilities/turn-detection/smart-turn-overview.md)):
  - Audio-only (16 kHz, up to 8 s), Whisper-Tiny backbone, about 8M parameters (8 MB int8), 23 languages including **Hindi**, BSD-2.
  - About 65 ms on a Pipecat Cloud 1x instance.
  - `SmartTurnParams`: `stop_secs` 3.0, `pre_speech_ms` 500, `max_duration_secs` 8.
- Other stop strategies: `SpeechTimeoutUserTurnStopStrategy` (0.6 s), `LLMTurnCompletionUserTurnStopStrategy` (the LLM marks a turn complete or incomplete), `ClassifierUserTurnStopStrategy` (v1.15).
- Backchannel-safe barge-in:
  - `MinWordsUserTurnStartStrategy(min_words=N)` applies only while the bot is speaking; shorter utterances are discarded.
  - `KrispVivaIPUserTurnStartStrategy` (Krisp SDK, `threshold` 0.5) predicts real interruptions versus "uh-huh/yeah".
- Mute strategies (`AlwaysUserMuteStrategy`, `FirstSpeechUserMuteStrategy`) block user input while the bot speaks. Frames with `interruptible=False` survive interruptions ([interruptions](https://docs.pipecat.ai/pipecat/fundamentals/interruptions.md)).
- Pipecat's guide recommends layering a short VAD, Smart Turn, and an LLM single-token completeness tag. It notes Smart Turn takes about 30 ms per classification and turn decisions land about 250 ms after a pause ([voiceaiandvoiceagents.com](https://voiceaiandvoiceagents.com/)).

## 4. Memory and context for a 45-minute session

**LiveKit** ([chat context](https://docs.livekit.io/agents/logic/chat-context.md), [handoffs](https://docs.livekit.io/agents/build/agents-handoffs.md), [tasks](https://docs.livekit.io/agents/logic/tasks.md))
- Structure:
  - `ChatContext.items` holds `message`, `function_call`, `function_call_output`, `agent_handoff` and `agent_config_update` items.
  - `session.history` is the full cross-agent history. Turn-time edits persist via `update_chat_ctx`.
- Truncation and filtering: `copy().truncate(max_items=N)` keeps the instructions and drops leading orphan function calls. `copy()` takes `exclude_instructions`, `exclude_function_call`, `exclude_handoff`, `exclude_empty_message` and `exclude_config_update`. `merge()` deduplicates by ID.
- **No automatic compaction** in a normal session.
  - The docs show a manual `summarize_session` recipe for handoffs.
  - The source has a private `ChatContext._summarize(llm, keep_last_turns=2)`. It replaces older items with one `<chat_history_summary>` message flagged `is_summary` and avoids summarizing summaries ([source](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/llm/chat_context.py)). It is a private API and may change.
- Handoffs: a new `Agent` or `AgentTask` starts with **empty** history unless `chat_ctx=` is passed. `TaskGroup` (beta) runs ordered `AgentTask`s over a shared context. With `summarize_chat_ctx=True` (the default), it condenses each group into one message when it completes, and the LLM can move back to earlier tasks.
- Persistence:
  - `ChatContext.to_dict()` and `ChatContext.from_dict()` exist in the source ([source](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/llm/chat_context.py)).
  - To restore, build the `ChatContext` and pass it as `Agent(chat_ctx=...)` ([chat context](https://docs.livekit.io/agents/logic/chat-context.md)).
- Reconnect ([LiveKit blog, 2026-06-17](https://livekit.com/blog/keep-your-agent-in-the-room-on-reconnect); [room_io source](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/voice/room_io/types.py)):
  - By default the session closes on `CLIENT_INITIATED`, `ROOM_DELETED` or `USER_REJECTED`, and a browser refresh counts as `CLIENT_INITIATED`.
  - To keep it: set `RoomOptions(close_on_disconnect=False)`, set `RoomConfiguration(departure_timeout=...)` (default 20 s) in the token, and reconnect with the same identity. The in-memory `ChatContext` is then intact.
  - For cross-session recovery, store state in a DB and rehydrate it at the start of the new session.

**Pipecat** ([context management](https://docs.pipecat.ai/pipecat/learn/context-management), [summarization](https://docs.pipecat.ai/pipecat/fundamentals/context-summarization.md))
- `LLMContext` plus `LLMContextAggregatorPair`. The user aggregator sits after STT; the assistant aggregator sits after `transport.output()` and records the text actually spoken (`TTSTextFrame`).
  - On interruption, only the words already spoken are committed, word by word for Cartesia, ElevenLabs and Rime ([interruptions](https://docs.pipecat.ai/pipecat/fundamentals/interruptions.md)).
- To edit context: `LLMMessagesAppendFrame`, `LLMMessagesUpdateFrame` (replace) and `LLMMessagesTransformFrame`. A `system_instruction` set on the LLM service survives replacement.
- Auto-summarization is off by default (`enable_auto_context_summarization=True` turns it on):
  - Triggers at `max_context_tokens` 8000 (estimated) or `max_unsummarized_messages` 20.
  - The rebuilt context is the system message, the summary, then the last `min_messages_after_summary` (4) messages, with `target_context_tokens` 6000. Function-call pairs are never split.
  - It runs in the background. `LLMContextSummaryConfig.llm` can route summaries to a cheaper model.
  - A manual `LLMSummarizeContextFrame` is available, and the `on_summary_applied` event reports the result.
- Pipecat Flows (now in core as `pipecat.flows` from 1.5.0) handles node-based conversations. `RESET_WITH_SUMMARY` is deprecated in favour of native summarization ([context strategies](https://docs.pipecat.ai/pipecat/flows/context-strategies.md)).
- Persisting and restoring across sessions is **not documented**. The pattern would be to serialize `LLMContext` messages and push them back with `LLMMessagesUpdateFrame` (**unverified**).
- General guidance from Pipecat's guide: summarizing or shortening context cuts latency and cost; keep tool call and result pairs matched; after an interruption, store only the text that was heard ([guide](https://voiceaiandvoiceagents.com/)).

## 5. Latency

- Pipecat's published voice-to-voice budget for a cascaded pipeline ([voiceaiandvoiceagents.com](https://voiceaiandvoiceagents.com/), updated June 2026):

  | Stage | ms |
  |---|---|
  | Mic, encoding, network and jitter, inbound | about 115 |
  | Transcription and endpointing | 300 |
  | LLM TTFB | 650 |
  | Sentence aggregation | 20 |
  | TTS TTFB | 120 |
  | Outbound encoding, network, jitter and speaker | about 90 |
  | **Total** | **about 1,293** |

  - The target is **1,500 ms** voice-to-voice. Demos reach about 500 ms. LLM TTFT of 600 ms or less is "fast enough".
  - LLM TTFT (median / P95): GPT-4.1 536 / 1,771; Gemini 2.5 Flash 597 / 1,137; **Claude Haiku 4.5 637 / 1,615**; GPT-5.1 739 / 1,492.
  - TTS time-to-first-audio (median): Cartesia Sonic 3.5 195 ms; Gradium 235; Deepgram Aura-2 310; ElevenLabs Turbo v2.5 330; Inworld 1.5 Max 337. The table is labelled June 2025.
- LiveKit publishes no single budget. It exposes per-turn metrics (`end_of_turn_delay`, `transcription_delay`, `llm_node_ttft`, `tts_node_ttfb`) and OpenTelemetry spans such as `eou_wait` ([data hooks](https://docs.livekit.io/deploy/observability/data.md), [session traces](https://docs.livekit.io/reference/agents/session-traces/)).
- Knobs that reduce latency, per LiveKit's tuning page ([tuning](https://docs.livekit.io/agents/logic/turns/tuning.md)):
  - Keep preemptive generation on, and optionally set `preemptive_tts: true`.
  - Lower `min_delay`, or try `"dynamic"` endpointing.
  - v1.9.1 keeps 0.5 s of pre-speech audio for better endpointing ([releases](https://github.com/livekit/agents/releases)).

## 6. Prompt caching (Anthropic)

([Anthropic prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching))

- How it works: the cached prefix is tools → system → messages, up to a `cache_control` breakpoint, and must match exactly.
  - Up to 4 breakpoints. Each breakpoint looks back 20 blocks.
  - Automatic mode: one top-level `cache_control` that moves forward as the conversation grows. Each turn reads the old prefix and writes only the new turns.
- TTL is 5 minutes by default, refreshed free on each hit and counted from the request start. `"ttl": "1h"` is optional.
- Prices (multiples of base input price):

  | Operation | Multiplier |
  |---|---|
  | 5 min write | 1.25× |
  | 1 h write | 2× |
  | Read | 0.1× (Opus/Sonnet 5.5: 0.05×) |

- Minimum cacheable prefix: 512 tokens on 5.x models; 4,096 on Haiku 4.5 and Opus 4.5/4.6. Below the minimum, no caching happens silently; check `cache_read_input_tokens`.
- What invalidates the cache:
  - Changing tool definitions invalidates everything.
  - Changing `tool_choice` or adding or removing images invalidates the messages.
  - Changing thinking or effort settings invalidates the messages, and on some models the tools and system too.
  - Any change in the system prompt invalidates the system prompt and the messages.
- Latency: the docs say caching improves TTFT for long prompts but give no figure in the sections read. The "up to 85%" figure seen elsewhere is **unverified**. Cache warm-up with `max_tokens: 0` is supported.
- LiveKit's Anthropic plugin takes `caching="ephemeral"`. It sets `cache_control` on the last system block, the last tool, the last assistant message, and the user message before it, all with a 5 min TTL ([plugin source](https://github.com/livekit/agents/blob/main/livekit-plugins/livekit-plugins-anthropic/livekit/plugins/anthropic/llm.py)). The docs page does not mention it ([LiveKit Anthropic docs](https://docs.livekit.io/agents/models/llm/anthropic.md)).
- Pipecat's Anthropic service takes `enable_prompt_caching` in `Settings`, and `system_prompt_cache_ttl` accepts `"5m"` or `"1h"` ([Pipecat Anthropic](https://docs.pipecat.ai/api-reference/server/services/llm/anthropic)). The docs disagree on whether the system prompt itself gets a marker (**unverified**; read the source of the pinned version).

## Implications for our design

1. **Fillers and backchannels**
   - Build our own backchannel processor on a separate audio track. In LiveKit that is `BackgroundAudioPlayer.play()`; it never goes through `say()` and never touches `ChatContext`.
   - Fire only when all of these hold:
     - the candidate has been speaking for at least about 0.7 s;
     - VAD has seen a pause of at least about 0.2–0.3 s;
     - the turn detector reports the utterance is *not* finished;
     - at least about 2.5 s have passed since the last backchannel;
     - a random draw passes (probability about 0.6–0.8).
     These are the `pipecat-backchannel` defaults; treat them as a starting point to tune.
   - Use clips pre-recorded in the interviewer's own TTS voice ("mm-hm", "right", "okay", "I see"), at least 2 per group, at about 0.6 volume. Mute backchannels while the candidate is reading out code or thinking silently.
   - Before committing, test that browser echo cancellation removes the second track. If it does not, the clip will trigger our own VAD.
2. **Thinking fillers**
   - Enable `thinking_sound` with a soft keyboard-typing clip.
   - For slow turns (long answers, or tool calls that advance the section), play a pre-synthesized short phrase ("okay, let me think about that") via `say(text, audio=cached, add_to_chat_ctx=False)` or the `FlushSentinel` pattern. Use it sparingly, not on every turn.
   - Keep preemptive generation on; keep `preemptive_tts` off at first.
3. **Turn detection settings (LiveKit, self-hosted)**
   - `turn_detection=inference.TurnDetector()`, which is `v1-mini` locally (Hindi supported).
   - `endpointing={"mode": "dynamic", "min_delay": 0.5, "max_delay": 3.0}`. Interview answers contain long thinking pauses, so lean towards a higher `max_delay` rather than lower.
   - `interruption={"mode": "adaptive", "min_duration": 0.5, "min_words": 2, "resume_false_interruption": True, "false_interruption_timeout": 2.0}`. Adaptive mode needs LiveKit Cloud credentials and allowance even when self-hosted; decide whether we accept that dependency. Without it, `min_words` of 2–3 is the fallback.
   - Make the intro and the closing statement uninterruptible.
   - Pipecat equivalent: Smart Turn v3 plus `MinWordsUserTurnStartStrategy(min_words=2–3)`.
4. **Memory layout**
   - Prompt order (stable to volatile): `[tools (fixed set for the whole interview)] → [system: persona + rubric + JD + resume + question plan] → [summaries of completed sections] → [current section's verbatim turns] → [small state note: section, time left]`.
   - Put the volatile state note at the end, as a message, never inside the system prompt, so the cache survives.
   - Use one `Agent` with a fixed tool set rather than handoffs that swap tools: changing tools invalidates the whole cache, and each new agent starts with empty history.
   - When the server advances a section through a tool call, summarize the finished section's turns into one `is_summary` message. This keeps claims made, probes asked, and evidence for scoring, using a cheaper LLM. Keep the full verbatim transcript in our DB for scoring, independent of the LLM context.
   - Persist interview state and the serialized `ChatContext` (`to_dict`) after every turn. On rejoin, set `close_on_disconnect=False` with a longer `departure_timeout` (for example 120–300 s) and the same identity. If the worker died, start a new session from `from_dict` plus the server state.
5. **Latency budget (target ≤1.5 s p50 voice-to-voice, as Pipecat recommends)**
   - Endpointing and STT about 300–500 ms.
   - LLM TTFT about 500–700 ms, helped by caching and preemptive generation.
   - Sentence aggregation about 20 ms.
   - TTS TTFB about 150–300 ms.
   - Transport about 200 ms.
   - Measure with LiveKit's `end_of_turn_delay`, `llm_node_ttft` and `tts_node_ttfb`.
6. **Prompt caching**
   - Use `anthropic.LLM(caching="ephemeral")`.
   - Keep the stable prefix of tools, system, JD and resume byte-identical for all 45 minutes. Its size is likely 3–8k tokens, which clears every minimum.
   - The 5-minute TTL is enough because turns are seconds apart. Consider a 1 h TTL only if long disconnects are common; the LiveKit plugin does not expose it, so that would need a custom plugin or a fork.
   - Track `cache_read_input_tokens` per turn.

## Open questions / not found

- Whether `BackgroundAudioPlayer.play()` during user speech affects LiveKit agent state, interruption logic, or the adaptive model. Not documented; prototype it.
- Whether browser echo cancellation suppresses both agent audio tracks (speech and background). Not documented; test it in Chrome and Safari.
- Adaptive interruption cost and limits when self-hosted (size of the "monthly development allowance"). Not stated in the pages read.
- Turn-detector accuracy on Indian English and Hindi-English code-switching. Neither vendor gives numbers for it. LiveKit's text model reports Hindi true-negative rate 96.3%, but that model is deprecated.
- No primary-source guidance on *how often* an interviewer should backchannel beyond the `pipecat-backchannel` defaults. No vendor research paper was found.
- Whether LiveKit stores interrupted agent text truncated to what was played. Implied but not confirmed in the pages read; Pipecat confirms it does.
- The Anthropic docs' quantitative latency gain from caching was not found in the sections read.
- Pipecat: no documented thinking-sound or persist/restore API.
