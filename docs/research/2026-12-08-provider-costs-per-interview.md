# Provider costs per 45-minute AI interview

Research date: 2026-12-08. Every price below was read on the cited page on this date (pay-as-you-go / self-serve list price unless stated). Items marked **[unverified]** come from a search-result snippet, a page that did not render fully, or general knowledge, and must be checked before we rely on them. Sarvam prices are in INR; this doc converts at an **assumed ₹90 = US$1 [unverified rate]**.

Pipeline assumed: browser WebRTC -> self-hosted LiveKit server (Oracle free VM) -> Python LiveKit Agents -> streaming STT -> text LLM -> streaming TTS; recordings to Cloudflare R2; pre-call LLM calls (resume summary, interview plan); one post-call scoring call.

## 1. Summary

### Per-interview totals (45 min, see section 9 for the arithmetic)

| Config | STT | Live LLM | TTS | Pre-call + scoring LLM | Infra + storage | **Total / interview** |
|---|---|---|---|---|---|---|
| Cheapest | Soniox real-time | Claude Haiku 5.5, cached | Google WaveNet (en-IN) | Haiku 5.5 plan + Sonnet 5.5 Batch scoring | Self-hosted, audio-only recording | **~US$0.22** |
| Balanced | Deepgram Nova-3 (en-IN) | Claude Haiku 5.5, cached | Sarvam Bulbul v4 Flash (en-IN) | Sonnet 5.5 plan + Sonnet 5.5 scoring | Self-hosted, 540p track recording | **~US$0.68** |
| Best quality | Deepgram Flux (built-in end-of-turn) | Claude Sonnet 5.5, cached | Cartesia Sonic 3.6 | Opus 5.5 plan + Opus 5.5 scoring | Self-hosted, 720p composite recording | **~US$1.40** |

Speech-to-speech, for comparison (voice loop only, no pre-call, scoring or recording): OpenAI gpt-realtime **~US$1.96** with good cache hits (cache misses push it far higher), gpt-realtime-mini **~US$0.79**, Gemini Live **~US$2.6-6.8**, OpenAI GPT-Live-1.1 **US$2.25 plus backend model usage**. The matching cascaded voice loop (STT + live LLM + TTS) costs **US$0.15 / 0.50 / 1.02** in the three configs.

### Key unit prices

| Category | Provider / model | Price | Source |
|---|---|---|---|
| STT | Soniox real-time | $0.12/hr ($0.002/min) | soniox.com/pricing |
| STT | AssemblyAI STT-3.7-Realtime / -Realtime-Agent | $0.30/hr / $0.45/hr | assemblyai.com/pricing |
| STT | AssemblyAI Universal-Streaming (being replaced) | $0.15/hr | assemblyai.com/pricing |
| STT | ElevenLabs Scribe v2 Realtime / v3 Live | $0.22/hr | elevenlabs.io/pricing/api |
| STT | Deepgram Nova-3 mono / multi | $0.0048 / $0.0058 per min | deepgram.com/pricing |
| STT | Deepgram Flux English / multi | $0.0065 / $0.0078 per min | deepgram.com/pricing |
| STT | Sarvam real-time (saaras:v4) | ₹0.49/min (~$0.0054) | sarvam.ai/api-pricing |
| STT | Google Speech-to-Text V2 standard | $0.016/min **[unverified]** | cloud.google.com/speech-to-text/pricing |
| STT | Azure S1 Speech to Text | $1.00/hr | Azure Retail Prices API |
| STT | Groq Whisper Large V3 Turbo (batch, not streaming) | $0.04/hr | console.groq.com/docs/models |
| TTS | Google WaveNet / Standard | $4 per 1M chars (4M free/month) | cloud.google.com/text-to-speech/pricing |
| TTS | Google Chirp 3 HD | $30 per 1M chars (1M free/month) | same |
| TTS | Sarvam Bulbul v4 Flash / v3 | ₹2 / ₹3 per 1k chars | sarvam.ai/api-pricing |
| TTS | Deepgram Aura-1 / Aura-2 | $0.015 / $0.030 per 1k chars | deepgram.com/pricing |
| TTS | Rime Mist v3 / Coda v2 | $0.030 / $0.050 per min (~1k chars) | rime.ai/pricing |
| TTS | Cartesia Sonic | ~$37-50 per 1M chars depending on plan | cartesia.ai/pricing |
| TTS | ElevenLabs Flash / Turbo | $0.04 per 1k chars | elevenlabs.io/pricing/api |
| Live LLM | Claude Haiku 5.5 (<=100k prompt) | $0.10 in / $0.01 cache hit / $0.50 out per MTok | platform.claude.com pricing |
| Live LLM | Claude Sonnet 5.5 | $2 in / $0.10 cache hit / $10 out | same |
| Live LLM | GPT-5-nano / GPT-5.4-mini | $0.05/$0.40 ; $0.75/$4.50 | developers.openai.com/api/docs/pricing |
| Live LLM | Gemini 2.5 Flash-Lite / 3.8 Flash | $0.10/$0.40 ; $0.75/$3.75 (doubles 2027-01-01) | aistudio.google.com/docs/pricing |
| Live LLM | Groq GPT-OSS 120B | $0.33 / $0.71, ~500 tok/s | console.groq.com/docs/models |
| Plan/score | Claude Opus 5.5 | $4 in / $20 out (Batch: $2 / $10) | platform.claude.com pricing |
| Storage | Cloudflare R2 Standard | $0.015/GB-month, egress free, 10 GB free | developers.cloudflare.com/r2/pricing |
| Media | LiveKit server + Agents | open source, $0 licence | livekit.com/pricing |

## 2. Streaming speech-to-text

| Provider / model | Streaming price | Free credit / tier | Indian English / Indic support | Documented latency | Source (accessed 2026-12-08) |
|---|---|---|---|---|---|
| **Deepgram Nova-3** monolingual | $0.0048/min PAYG; $0.0042 Growth | $200 credit, no expiry, no card | `en-IN` listed for Nova-3; `hi` in the multilingual list | none on the pages read | https://deepgram.com/pricing ; https://developers.deepgram.com/docs/models-languages-overview |
| Deepgram Nova-3 multilingual | $0.0058/min PAYG; $0.0050 Growth | same | Hindi + English codes; Hindi-English code-switching in streaming **not confirmed** in docs | none | same |
| **Deepgram Flux** (STT with built-in end-of-turn detection) | English $0.0065/min; multi $0.0078/min | same | `flux-general-en` = "English (all accents)", no explicit en-IN; `flux-general-multi` includes `hi` | ~260 ms end-of-turn detection (vendor claim) | https://developers.deepgram.com/docs/flux/quickstart |
| AssemblyAI STT-3.7-Realtime | $0.30/hr ($0.005/min) | $50 credit, no card | Languages **not documented** on the streaming pages read | none documented | https://www.assemblyai.com/pricing |
| AssemblyAI STT-3.7-Realtime-Agent | $0.45/hr ($0.0075/min) base; add-ons e.g. Voice Focus +$0.10/hr, diarization +$0.12/hr | same | not documented | none documented | same |
| AssemblyAI Universal-Streaming EN / multilingual | $0.15/hr | same | not documented | — | same (marked "replaced") |
| **Soniox** real-time | $0.12/hr (~$0.002/min); token-billed | not stated | "60+ languages"; Indian English / Hindi not named on pricing page | not quantified | https://soniox.com/pricing |
| **Sarvam saaras:v4** (WebSocket streaming) | ₹0.49/min PAYG (~$0.0054); down to ₹0.38/min on Business plan | ₹100 credit | `en-IN` plus 22 Indic languages; `codemix` mode (English in Latin script, Indic in native script) | "milliseconds" claim only, no figure | https://www.sarvam.ai/api-pricing ; https://docs.sarvam.ai/api-reference-docs/speech-to-text/apis/streaming |
| ElevenLabs Scribe v2 Realtime / v3 Live | $0.22/hr | Free plan includes realtime hours (page inconsistent: 4.5 vs 2.5 h) | not checked | ~150 ms (v2 Realtime) | https://elevenlabs.io/pricing/api |
| Google Speech-to-Text V2 (Chirp 3 supports streaming) | $0.016/min for first 500k min/month; $0.003/min dynamic batch **[unverified: pricing page truncated, figures from search snippet of the official page]** | not verified | en-IN not verified | not found | https://cloud.google.com/speech-to-text/pricing |
| Azure Speech S1 real-time | $1.00/hr (Retail Prices API, Central India meter "S1 Speech To Text") | F0: 5 audio hours/month free | en-IN **[unverified]** | not found | https://prices.azure.com/api/retail/prices ; https://azure.microsoft.com/en-in/pricing/details/speech/ |
| Cartesia Ink | 3 credits per audio second; $0.40/hr quoted for Scale plan only | included in plan credits | not checked | not found | https://cartesia.ai/pricing |
| OpenAI gpt-4o-mini-transcribe / gpt-transcribe | ~$0.003 / ~$0.0045 per min | none | not checked | not found | https://developers.openai.com/api/docs/pricing |
| Groq Whisper Large V3 Turbo | $0.04/hr (file transcription, not true streaming) | — | Whisper multilingual | — | https://console.groq.com/docs/models |

Billing basis: AssemblyAI bills streaming by **WebSocket open time**, not audio sent, so the session must be closed when the call ends. Deepgram's streaming billing basis was not checked **[unverified]**; this estimate assumes the full 45 minutes is billed.

Limits: Deepgram PAYG allows 150 concurrent streams (Growth 225). AssemblyAI free accounts get 5 new streams per minute (paid 100-200), and sessions auto-close after 3 h.

## 3. Streaming text-to-speech

Interview TTS volume: ~12,000 characters per interview (section 9).

| Provider / model | Price | $ per interview (12k chars) | Free tier | Indian English voices | Time to first audio | Source |
|---|---|---|---|---|---|---|
| Google WaveNet / Standard | $4 per 1M chars | $0.048 | 4M chars/month free (~333 interviews) | en-IN voices **[unverified]**; streaming synthesis for these voices **[unverified]** | not found | https://cloud.google.com/text-to-speech/pricing |
| Google Neural2 | $16 per 1M | $0.19 | 1M free | [unverified] | not found | same |
| Google Chirp 3 HD | $30 per 1M | $0.36 | 1M free (~83 interviews) | [unverified] | not found | same |
| Google Gemini 3.8 Flash TTS (preview) | $0.50 in / $9 out per 1M tokens (25 audio tokens/s) until 2026-12-31, doubling from 2027-01-01 | ~13.5 min x 60 x 25 = 20,250 tokens -> ~$0.18 | — | not checked | not found | same |
| Azure neural TTS | Retail API shows "S1 Text To Speech Characters" $4/1M and "Neural HD" $22/1M; which meter covers standard neural voices is **unclear [unverified]** | $0.048-0.26 | 0.5M chars/month free | en-IN [unverified] | not found | https://prices.azure.com/api/retail/prices |
| **Sarvam Bulbul v4 Flash** (real-time, streaming, WebSocket) | ₹2 per 1k chars PAYG (₹1.6 Business) | ₹24 ≈ $0.27 | ₹100 credit | Yes: `en-IN` plus 10 Indic languages; 200+ persona voices (default `shubh_enhi_ads`) | no figure published | https://www.sarvam.ai/api-pricing ; https://docs.sarvam.ai/api-reference-docs/text-to-speech/convert |
| Sarvam Bulbul v3 | ₹3 per 1k | ₹36 ≈ $0.40 | same | `en-IN`, 37 speakers | — | same |
| Deepgram Aura-1 / Aura-2 | $0.015 / $0.030 per 1k chars | $0.18 / $0.36 | shares the $200 credit | **No** Indian-English or Hindi voices listed (accents: US, UK, AU, IE, PH) | not documented | https://deepgram.com/pricing ; https://developers.deepgram.com/docs/tts-models |
| Rime Mist v3 / Coda v2 | $0.030 / $0.050 per min (Rime estimates ~1k chars per min) | ~$0.41 / $0.68 (13.5 min) | $50/month free, renews monthly (~120 Mist interviews) | Mist v3: English (accent not stated), no Hindi; Coda v2: Hindi + English, no Indian-English label | Server-side P50: 37 ms (Mist v3), 30 ms (Coda v2) | https://rime.ai/pricing |
| **Cartesia Sonic 3.6** | Plan credits, 1 credit ≈ 1 char. Pro $5 for 100k; Startup $49 for 1.25M (overage $45/1M); Scale $299 for 8M (overage $38/1M) | $0.47-0.54 (Startup) | Free: 20k credits/month | Hindi + Hinglish; "Indian English support" per Sonic page footnote; no specific Indian voice confirmed | "under 90 ms" first audio (vendor claim) | https://cartesia.ai/pricing ; https://cartesia.ai/sonic ; https://docs.cartesia.ai/build-with-cartesia/tts-models/latest |
| ElevenLabs Flash / Turbo | $0.04 per 1k chars; plan bundles, e.g. Pro $99 for 2.475M Flash chars | $0.48 at list (~$0.48 effective on Pro) | Free: 20k Flash chars/month | not checked | ~75 ms (Flash/Turbo) | https://elevenlabs.io/pricing/api |
| ElevenLabs v3 Conversational | $0.04 per 1k | $0.48 | — | — | ~280 ms | same |
| OpenAI tts-1 / gpt-4o-mini-tts | $15 per 1M chars / $12 per 1M audio tokens | $0.18 / not computed | — | not checked | not found | https://developers.openai.com/api/docs/pricing |
| Soniox TTS | ~$0.70 per hour of generated audio | ~$0.16 | — | not checked | — | https://soniox.com/pricing |

Concurrency caps on the cheap self-serve plans are tight. Cartesia allows 2 concurrent TTS streams (Free), 3 (Pro), 5 (Startup) and 15 (Scale). ElevenLabs allows 4 to 40 concurrent calls depending on tier.

## 4. Text LLM for the live conversation

All prices are per 1M tokens, standard tier, read 2026-12-08.

| Model | Input | Cached input | Output | Notes | Source |
|---|---|---|---|---|---|
| **Claude Haiku 5.5** (prompt <=100k) | $0.10 | $0.01 hit; $0.125 5-min write | $0.50 | Prompts over 100k cost $0.50 / $2.50. Adaptive thinking is on by default at `medium` effort; it can be disabled at `high` effort or below. Tool-use system prompt adds 286 tokens. | https://platform.claude.com/docs/en/about-claude/pricing |
| Claude Sonnet 5.5 | $2.00 | $0.10 hit (0.05x); $2.50 5-min write | $10.00 | `thinking: disabled` returns a 400 error; use `between_tools` or low effort | same |
| Claude Haiku 4.5 | $1.00 | $0.10 | $5.00 | older, 10x the price of Haiku 5.5 | same |
| GPT-5-nano | $0.05 | $0.005 | $0.40 | | https://developers.openai.com/api/docs/pricing |
| GPT-5.4-nano | $0.20 | $0.02 | $1.25 | | same |
| GPT-5-mini | $0.25 | $0.025 | $2.00 | | same |
| GPT-5.4-mini | $0.75 | $0.075 | $4.50 | | same |
| Gemini 2.5 Flash-Lite | $0.10 | $0.01 | $0.40 | free tier available | https://aistudio.google.com/docs/pricing |
| Gemini 3.1 Flash-Lite | $0.25 | $0.025 | $1.50 | | same |
| Gemini 3.8 Flash | $0.75 (until 2026-12-31), then $1.50 | $0.075, then $0.15 | $3.75, then $7.50 | promo price ends 2027-01-01 | same |
| Groq GPT-OSS 120B / 20B | $0.33 / $0.17 | not listed | $0.71 / $0.36 | ~500 / ~1,000 tok/s; Llama models "contact sales" | https://console.groq.com/docs/models |
| Cerebras GPT-OSS 120B, Qwen 3.8 27B | **price not found** (pricing page did not render) | — | — | ~3,000 / ~1,850 tok/s; $5 one-time promo credit | https://inference-docs.cerebras.ai/models/overview ; https://www.cerebras.ai/pricing |
| Sarvam 105B (introductory) | ₹10 | ₹0.25 | ₹25 | Indian-hosted option | https://www.sarvam.ai/api-pricing |

Time to first token: none of the Anthropic, OpenAI or Google pricing pages publishes a TTFT figure. Only throughput is documented (Groq, Cerebras). **Not found.**

Prompt caching (Anthropic): 5-minute writes cost 1.25x the input price and 1-hour writes cost 2x. Reads cost 0.1x on most models but 0.05x on Opus 5.5 and Sonnet 5.5. Our turns arrive well inside 5 minutes, so the 5-minute cache stays warm all interview. The Claude API has no free tier (minimum purchase $5). Claude 4.7+ models use a tokenizer that produces about 30% more tokens for the same text; the Claude estimates below include this.

## 5. Claude models for planning and post-call scoring

| Model | Input | Output | Batch (50% off, async) | Source |
|---|---|---|---|---|
| Claude Sonnet 5.5 | $2 | $10 | $1 / $5 | https://platform.claude.com/docs/en/about-claude/pricing |
| Claude Opus 5.5 | $4 | $20 | $2 / $10 | same |
| Claude Fable 5.2 (top tier) | $8 | $40 | $4 / $20 | same |
| Claude Opus 5.5 fast mode | $8 | $40 | not with Batch | same |

All current Claude models except Haiku 5.5 bill the full 1M context at standard price. Scoring is not latency-sensitive, so the Batch API halves its cost.

## 6. Speech-to-speech models (only to size the comparison)

| Model | Price basis | Per-interview estimate (45 min) | Source |
|---|---|---|---|
| OpenAI gpt-realtime | Audio $32 in / $0.40 cached / $64 out per 1M; user audio 600 tok/min, model audio 1,200 tok/min; every response re-sends the whole conversation | **~$1.96** if caching hits (see 9.6); caching is "best effort", and misses on the history re-reads alone would add ~$25 | https://developers.openai.com/api/docs/pricing ; https://developers.openai.com/api/docs/guides/realtime-costs |
| OpenAI gpt-realtime-mini | Audio $10 / $0.30 / $20 | **~$0.79** | same |
| OpenAI GPT-Live-1.1 (full duplex) | $0.05/min active, $0.02/min standby, billed per second; backend model and tool usage billed separately | **$2.25 + backend model** | https://developers.openai.com/api/docs/models/gpt-live-1.1 |
| Gemini Live (`gemini-3.8-live`, `gemini-4-live`) | Audio in $3/1M (~$0.005/min), audio out $12/1M (~$0.018/min), 25 tok/s. The **whole session context is re-billed every turn** at the input rate (sliding-window compression can cap this). | **~$2.6** with a 16k sliding window; **~$4.8** speech-only, no compression; **~$6.8** if all session audio including silence is tokenised | https://aistudio.google.com/docs/pricing ; billing behaviour from https://ai.google.dev/gemini-api/docs/live-api/best-practices (via search summary **[partly unverified]**) |

The quoted per-minute figures ($0.005 + $0.018) look cheap. The per-turn re-billing of accumulated audio is what makes a 45-minute call expensive.

## 7. LiveKit

- **Self-hosted:** The LiveKit media server and the Agents framework are "completely open source" ($0 licence). Cost is our VM only. Egress, the recording service, is deployed separately when self-hosting and needs its own CPU: room-composite egress runs headless Chrome. Source: https://livekit.com/pricing ; https://docs.livekit.io/home/egress/overview/
- **Turn detector:** `v1-mini` runs locally on CPU (~310-340 MB RAM per copy), "free to use in any context", under the LiveKit Model License. The text turn detector takes ~50-160 ms per turn and supports English plus 13 languages including Hindi. The full multimodal `v1` model is served by LiveKit Inference. Self-hosted agents get a development allowance on Build, then fall back to local models; on Ship/Scale they pay **$0.50 per 1,000 end-of-turn requests** and **$1.20 per 1,000 adaptive-interruption requests**. Use compute-optimised, not burstable, instances. Source: https://docs.livekit.io/agents/build/turns/turn-detector/ ; https://livekit.com/pricing
- **LiveKit Cloud (if we ever move off self-hosting):**
  - Build: $0, 1,000 agent-session minutes, 5,000 WebRTC minutes, 5 concurrent agent sessions, 1,000 recording minutes.
  - Ship: from $50/month, 5,000 agent minutes then $0.01/min, recordings $0.005/min after 5,000.
  - Scale: from $500/month.
  - Track egress $0.001/min. Voice isolation (Krisp/ai-coustics) $0.0012/min after the included minutes.
  - On Cloud, one 45-minute interview would add about $0.45 in agent minutes plus about $0.23 in recording beyond the free allowance. Self-hosting avoids both.
- **Noise cancellation on self-hosted:** whether it is available and what it costs was **not found**.

## 8. Cloudflare R2 and recording size

R2 Standard pricing (https://developers.cloudflare.com/r2/pricing/, 2026-12-08):

- Storage: $0.015/GB-month.
- Class A operations (writes): $4.50 per million. Class B operations (reads): $0.36 per million.
- Internet egress: free.
- Free each month: 10 GB-month of storage, 1M Class A ops, 10M Class B ops.
- Infrequent Access: $0.01/GB-month, no free tier.

Recording size for 45 min (2,700 s), size = bitrate x 2,700 / 8:

| Recording type | Bitrate (source) | Size per interview | R2 cost per month stored |
|---|---|---|---|
| Room-composite MP4, LiveKit preset `H264_720P_30` | 3,000 kbps video (proto comment) + 128 kbps audio (default) | ~1.06 GB | ~$0.016 |
| Candidate camera track at publisher preset h720 (upper bound) | 1.7 Mbps max | ~574 MB | ~$0.0086 |
| Candidate track at h540 | 0.8 Mbps max | ~270 MB | ~$0.004 |
| Candidate track at h360 | 0.45 Mbps max | ~152 MB | ~$0.0023 |
| Audio only, Opus "speech" preset, 2 tracks | 24 kbps each | ~16 MB | ~$0.0002 |

Bitrate sources: `livekit_egress.proto` `EncodingOptionsPreset` comments and defaults (https://raw.githubusercontent.com/livekit/protocol/main/protobufs/livekit_egress.proto); `VideoPresets` and `AudioPresets` in the LiveKit JS SDK (https://raw.githubusercontent.com/livekit/client-sdk-js/main/src/room/track/options.ts). Publisher figures are caps; real WebRTC bitrate adapts and is usually lower.

The free 10 GB holds about 9 composite-720p interviews, about 37 at 540p, or about 600 audio-only recordings at any one time. Upload operations (multipart, under ~100 per file) cost almost nothing.

## 9. Worked estimate: one 45-minute interview

### 9.1 Assumptions

| Item | Value | Note |
|---|---|---|
| Duration | 45 min = 2,700 s | |
| Candidate speaking | 60% = 27 min at ~130 wpm | 3,510 words (pauses while thinking) |
| AI speaking | 30% = 13.5 min at ~150 wpm | 2,025 words |
| Silence / overlap | 10% | |
| TTS characters | 2,025 words x ~6 chars (incl. space) | **~12,000 chars** |
| STT billed minutes | 45 (stream open all call) | AssemblyAI bills open time; Deepgram assumed the same |
| LLM turns | 50 calls (~40 Q/A exchanges plus follow-ups and re-prompts) | |
| Tokens per word | 1.4 generic; x1.3 for Claude 4.7+ tokenizer = 1.82 | per Anthropic tokenizer note |
| Static prefix (system prompt, interview plan, resume summary, tool definitions) | 4,000 generic / 5,200 Claude tokens | |
| Full transcript at end of call (H) | 5,535 words -> 7,749 generic / 10,074 Claude tokens | |
| Output per turn | 150 generic / 195 Claude tokens (~40 spoken words + tool call + small thinking) | 50 turns -> 7,500 / 9,750 |
| Input per turn k | static + H x (k-1)/50 | grows linearly |

Totals over 50 turns (Claude tokenizer, generic in brackets):

- **Without caching:** input = 50 x 5,200 + 10,074 x (0+1+...+49)/50 = **506,806** (389,850) tokens.
- **With prompt caching (append-only history, 5-minute TTL kept warm):** each prefix is written once and re-read every turn. Cache writes ≈ static + transcript = **15,274** (11,749). Cache reads = **491,532** (378,101).
- **With summarised memory instead of full history** (static + ~2,300-token rolling summary and recent-turns window): 50 x (5,200 + 2,990) = **409,500** (315,000) uncached. The summary changes every turn, so the prefix after the static part cannot be cached.

### 9.2 Live-LLM cost per interview

| Model | No cache | Prompt cache | Summarised memory, no cache |
|---|---|---|---|
| Claude Haiku 5.5 | 506,806x$0.10 + 9,750x$0.50 = **$0.056** | 491,532x$0.01 + 15,274x$0.125 + 9,750x$0.50 = **$0.012** | 409,500x$0.10 + $0.0049 = **$0.046** |
| Claude Sonnet 5.5 | 506,806x$2 + 9,750x$10 = **$1.11** | 491,532x$0.10 + 15,274x$2.50 + 9,750x$10 = **$0.185** | 409,500x$2 + $0.0975 = **$0.92** |
| Claude Opus 5.5 (not recommended live) | $2.22 | 491,532x$0.20 + 15,274x$5 + 9,750x$20 = **$0.37** | — |
| GPT-5-nano | **$0.023** | 378,101x$0.005 + 11,749x$0.05 + 7,500x$0.40 = **$0.0055** | — |
| GPT-5.4-mini | **$0.326** | **$0.071** | — |
| Gemini 2.5 Flash-Lite | **$0.042** | **$0.008** | — |
| Gemini 3.8 Flash (2026 promo price) | **$0.32** | **$0.065** (doubles 2027-01-01) | — |
| Groq GPT-OSS 120B | **$0.134** | no cache price listed | — |

(All products are tokens x $ per MTok / 1e6.)

Takeaway: a 45-minute transcript is only ~10k tokens, so **prompt caching cuts live-LLM cost about 5-6x**. Summarised memory saves only ~20% and breaks caching, so it is not worth it for cost at this length.

### 9.3 Pre-call and post-call LLM calls

- **Pre-call:** resume summary (4k in / 0.8k out) plus interview plan (5k in / 2.5k out) = **9k in, 3.3k out** (Claude tokens).
- **Scoring:** timestamped transcript ~12k (10k text + ~20% timestamps) + plan, rubric and instructions 5k = **17k in**. Output is ~4k of scores and evidence plus ~6k thinking = **10k out**.

| Call | Haiku 5.5 | Sonnet 5.5 | Sonnet 5.5 Batch | Opus 5.5 | Opus 5.5 Batch |
|---|---|---|---|---|---|
| Pre-call (9k / 3.3k) | $0.0026 | 9k x $2 + 3.3k x $10 = $0.051 | — (needed before the call) | 9k x $4 + 3.3k x $20 = $0.102 | — |
| Scoring (17k / 10k) | $0.007 | 17k x $2 + 10k x $10 = $0.134 | $0.067 | 17k x $4 + 10k x $20 = $0.268 | $0.134 |

### 9.4 Three configurations

| Line item | Cheapest | Balanced | Best quality |
|---|---|---|---|
| STT (45 min) | Soniox $0.12/hr x 0.75 h = **$0.090** | Deepgram Nova-3 en-IN $0.0048 x 45 = **$0.216** | Deepgram Flux EN $0.0065 x 45 = **$0.293** |
| Live LLM (cached) | Haiku 5.5 **$0.012** | Haiku 5.5 **$0.012** | Sonnet 5.5 **$0.185** |
| TTS (12k chars) | Google WaveNet en-IN $4/1M = **$0.048** ($0 within 4M free chars/month) | Sarvam Bulbul v4 Flash ₹2/1k = ₹24 ≈ **$0.267** | Cartesia Sonic 3.6 at Startup overage $45/1M = **$0.540** |
| Turn detection | LiveKit `v1-mini` local, $0 | LiveKit `v1-mini` local, $0 | Flux built-in end-of-turn, $0 extra |
| Pre-call LLM | Haiku 5.5 **$0.003** | Sonnet 5.5 **$0.051** | Opus 5.5 **$0.102** |
| Scoring LLM | Sonnet 5.5 Batch **$0.067** | Sonnet 5.5 **$0.134** | Opus 5.5 **$0.268** |
| LiveKit server, agent, egress | self-hosted on Oracle free VM, **$0** | **$0** | **$0** |
| Recording on R2 (per month kept) | audio-only 16 MB, **$0.0002** | 540p track 270 MB, **$0.004** | 720p composite 1.06 GB, **$0.016** |
| **Total** | **≈ $0.22** | **≈ $0.68** | **≈ $1.40** |
| Voice loop only (STT + LLM + TTS) | $0.15 | $0.50 | $1.02 |
| Per minute | ~$0.005 | ~$0.015 | ~$0.031 |

At 100 interviews per month: ~$22 / ~$68 / ~$140. Free allowances lower this further in the first months:

- Deepgram's $200 credit covers ~925 Nova-3 interviews.
- Google's 4M free WaveNet characters cover ~333 interviews a month.
- Rime's $50/month free covers ~120 Mist v3 interviews.

### 9.5 Sensitivity

- **Live-LLM output:** if output per turn triples (more thinking), Sonnet 5.5 adds ~$0.20 per interview; Haiku 5.5 adds ~$0.01.
- **Cache misses:** if the cache misses (history edited, TTL lapses), Sonnet 5.5 live goes from $0.185 to ~$1.11.
- **TTS is the swing item:** across vendors it ranges from $0.05 to $0.68 per interview, about 3x the STT range.
- **Exchange rate:** INR prices move with it. At ₹85 the Sarvam TTS is $0.28; at ₹95 it is $0.25.

### 9.6 Speech-to-speech arithmetic (for comparison)

Audio tokens: candidate 27 min = 16,200 input tokens; AI 13.5 min = 16,200 output tokens; history re-read ≈ 810k cached audio tokens; system prompt 4k x 50 = 200k cached tokens.

- **gpt-realtime:** 16,200 x $64 + 16,200 x $32 + 810k x $0.40 + 200k x $0.40 (all per 1M tokens) = $1.04 + $0.52 + $0.32 + $0.08 = **$1.96**.
- **gpt-realtime-mini:** $0.32 + $0.16 + $0.24 + $0.06 = **$0.79**.
- **Gemini Live, speech-only:** 40,500 input + 20,250 output audio tokens. The context re-billed per turn averages ~30k x 50 = 1.52M x $3 = $4.56, plus 20,250 x $12 = $0.24, giving **$4.80**.
  - With a 16k sliding window: **~$2.64**.
  - With all session audio tokenised: **~$6.82**.

None of these figures includes pre-call, scoring or recording.

## 10. Implications for our design

1. **The cascaded pipeline is confirmed as the cheaper path, by 3-10x.** The balanced cascaded voice loop (~$0.50) costs a quarter of gpt-realtime (~$1.96) and about a fifth to a tenth of Gemini Live ($2.6-6.8). Only gpt-realtime-mini (~$0.79) comes close, and it still costs more than the balanced loop.
2. **Make the live context append-only so prompt caching works.** Keep the system prompt, plan and resume summary frozen at the top, add turns at the end, and never rewrite history. That one rule is worth ~5x on live-LLM cost. Do **not** build summarised memory for cost reasons; at ~10k transcript tokens it saves little and defeats caching.
3. **Claude Haiku 5.5 is cheap enough that the live-LLM line hardly matters** (~1 cent per interview). Choose the live model on latency and question quality, not price. Sonnet 5.5 adds ~$0.17 per interview. Haiku 5.5 thinks at `medium` effort by default, so set effort or disable thinking explicitly, then measure time to first token ourselves: no vendor publishes a TTFT figure.
4. **TTS is the biggest and most variable line.** Pick it by A/B listening with Indian candidates. Sarvam Bulbul (native `en-IN` voices) and Cartesia Sonic (Indian English / Hinglish, <90 ms claim) are the two to test. Deepgram Aura has no Indian voices.
5. **For STT, Deepgram Nova-3 is the safe default:** `en-IN` is explicitly supported and the $200 credit covers our whole pilot. Flux adds built-in end-of-turn detection for $0.08 more per interview. Soniox and Sarvam saaras:v4 (en-IN plus codemix) deserve a bake-off on our own recordings.
6. **Score with the Batch API.** Scoring is async anyway, and Batch halves the cost (Opus 5.5 scoring $0.27 -> $0.13). Opus for scoring is affordable even in the cheapest config.
7. **Self-hosting LiveKit saves ~$0.68 per interview** compared with LiveKit Cloud agent and recording minutes. Use the local `v1-mini` turn detector (free) or Flux; the hosted multimodal detector is billed per request once outside the dev allowance.
8. **Recording format is a storage decision, not a cost one.** Even 720p composite is ~$0.016 per interview per month on R2 with free egress. The real constraint is CPU on the free VM if we run room-composite egress (headless Chrome). Track egress (no transcode) or audio-only plus a low-res candidate track is lighter.
9. **Watch the concurrency caps on self-serve plans.** Cartesia Startup allows 5 concurrent TTS streams and ElevenLabs Pro allows 20 calls. These, not price, may limit parallel interviews.

## 11. Open questions / not found

- **Google Speech-to-Text V2 price:** the pricing page did not render; the $0.016/min figure is from a search snippet. en-IN support for Chirp 3 streaming is also unverified.
- **Azure:** the public page masks prices. The Retail Prices API gives S1 STT $1/hr, "S1 Text To Speech Characters" $4/1M and Neural HD $22/1M; which meter applies to standard neural voices, and whether en-IN neural voices are available, are unverified.
- **Cerebras:** per-token prices were not found because the pricing page did not render.
- **Time to first token** for Claude Haiku 5.5 / Sonnet 5.5, GPT-5.x mini/nano and Gemini Flash: not documented on primary pages. Measure from an Indian-region VM.
- **Deepgram:** whether streaming STT is billed by audio duration or connection time is unverified. Hindi-English code-switching in Nova-3/Flux streaming is not confirmed.
- **AssemblyAI streaming:** language and accent support (Indian English) and latency figures were not documented on the pages read.
- **Soniox:** free credits and explicit Indian English / Hindi support were not stated on the pricing page.
- **Sarvam:** published latency figures, the concurrency limits per plan, and the exact streaming TTS endpoint behaviour (the doc read covers REST) still need checking.
- **Indian English voices** for Google, Azure, ElevenLabs and Cartesia need confirming in each voice library.
- **Oracle Cloud Always Free:** the VM shape (Ampere A1 OCPU/RAM), the outbound bandwidth allowance, and whether LiveKit Egress runs on ARM were not verified. The $0 infra line depends on these.
- **Noise cancellation** (Krisp / ai-coustics) for self-hosted LiveKit agents: availability and pricing were not found.
- **OpenAI Realtime:** the effective cache-hit rate on real sessions is unknown. **Gemini Live:** whether silence is tokenised and the exact compression behaviour are unknown. Both widen the speech-to-speech ranges above.
- **INR/USD rate** of ₹90 is assumed, not sourced.
