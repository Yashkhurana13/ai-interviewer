# Open-source research: AI interviewers and real-time voice stacks

Date: 2026-12-06. Facts were read from GitHub READMEs, source code and official docs on that date. Star counts are approximate.

## Main finding

No mature open-source project combines all of these:
- real-time voice and video
- a hiring screener built for engineers
- scorecards backed by evidence

The serious projects fall into two groups:
- **Hiring platforms with weak scoring** (FoloUp, Aural)
- **Well-engineered but young agent systems** (DeepInterview, AutoView)

That gap is where this product fits.

## AI interviewer projects

| Project | What it is | Architecture in brief | Take | Avoid |
|---|---|---|---|---|
| [FoloUp](https://github.com/FoloUp/FoloUp) (~1.3k★, MIT) | Hiring screener, voice | Next.js + Supabase. The voice call is fully outsourced to Retell AI. One prompt after the call does the analysis. | Product shape: roles → invite links → results dashboard | Lock-in to one vendor. A single 0–100 score covering "confidence/attitude" with no evidence. |
| [Aural](https://github.com/1146345502/aural-oss) (238★, MIT) | Hiring screener, chat/voice/video, practice mode | Next.js + tRPC + Supabase. A separate WebSocket voice relay to speech-to-speech models. Code editor and whiteboard question types. | Budget of follow-ups per question. An integrity log: debounced tab-blur, pastes from **outside** the page only, multiple screens. A pre-interview device checklist. | The LLM moves the interview forward by emitting text markers (`[NEXT_QUESTION]`). Scores "tone" from filler words. |
| [DeepInterview](https://github.com/ngoanpv/DeepInterview) (81★, Apache-2.0) | Practice tool, voice | **LiveKit Agents** + LangGraph. Cascaded STT→LLM→TTS for control over transcripts. Separate prep / live / post phases. | Lean live loop driven by **tool calls** (`get_next_question`, `save_answer`). Rubrics per question with an evidence field. A shared typed context. Session guards. Mock provider adapters so CI runs without keys. | Immature. No proctoring. |
| [AutoView](https://github.com/lulululu-debug/AutoView) (2★, MIT) | Hiring screener with avatar and camera | FastAPI + Postgres/Redis/Milvus. Five single-purpose agents, with one orchestrator coordinating them. | Project questions generated **after the self-intro**, targeting doubtful resume claims. Follow-ups decided by whether there is enough evidence. **Soft signals never reach the score.** Every decision logged so a run can be replayed. Simulated candidates and fairness probes. | Almost no adoption, so its claims are unverified. |
| [Interviewer](https://github.com/IliaLarchenko/Interviewer) (127★, stale) | Practice tool, coding/system design | Gradio. Streaming STT/LLM/TTS. | **Hidden interviewer notes** that the grader reads later. Never gives feedback during the interview. Simulated candidates in tests (normal / empty / gibberish / repeat). | Stale. |
| [Prepwise](https://github.com/adrianhajdin/ai_mock_interviews) (576★, no licence) | Tutorial practice app | Next.js + Firebase + Vapi + Gemini structured output | Feedback as structured output against a typed schema | Scores "culture fit" from the transcript |
| [mia-agent](https://github.com/mariomka/mia-agent) (AGPL) | Interview agent for user research | Text only | Ending the interview is a tool call. Cost tracked per session. Abandoned sessions closed automatically. | AGPL licence |

## Real-time voice building blocks

- **LiveKit Agents** (Apache-2.0, ~15.5k★, very active). A self-hostable WebRTC media server plus Egress recording. It has:
  - about 95 provider plugins, including AssemblyAI, Sarvam and Deepgram for speech-to-text
  - avatar plugins: Simli, bitHuman, Anam, Tavus, HeyGen
  - adaptive interruption handling (it must be switched on explicitly when self-hosting)
  - a turn-detector model (the best version is billed per request when self-hosting)
  - agent handoffs
  - a test framework that uses LLM judges
- **Pipecat** (BSD-2, ~17.6k★, very active). Pipelines of frame processors. **Smart Turn v3.2** is a fully open turn detector that covers English and Hindi. Pipecat Flows is now part of core Pipecat, but works only with cascaded pipelines. It has fewer avatar plugins.
- **Avoid:** TEN Framework (its licence restricts uses that compete with Agora) and Vocode (no activity since 2024).
- **Timed sections:** neither framework has timers. Use one agent per section, an outside controller that holds the time budget, and a `section_complete` tool.
- **Avatars.** Prices are approximate and come from a vendor-written comparison, so check them:

  | Provider | Price per minute |
  |---|---|
  | Simli | ~$0.01 |
  | bitHuman | ~$0.02–0.04 |
  | Anam | ~$0.11–0.16 |
  | HeyGen | ~$0.09–0.18 |
  | Tavus | ~$0.31 |

  Self-hosting an open model like MuseTalk needs a GPU for every concurrent call.
- **Proctoring in the browser:** MediaPipe Face Landmarker can detect several faces, head pose and eye-look blendshapes on the candidate's device. Tab switches come from `visibilitychange` and `blur` events. Events go to the agent over the LiveKit data channel.
- **Speech-to-text for Indian English:** the only published numbers come from a vendor (AssemblyAI). Its Indian-accent WER figures:

  | Model | WER |
  |---|---|
  | AssemblyAI | ~5.3% |
  | AWS | 6.4% |
  | Gemini Live | 6.6% |
  | GPT-4o Transcribe | 7.2% |
  | Deepgram Nova-3 | 9.6% |

  Sarvam evaluates on AI4Bharat's Svarah benchmark but publishes no figures. **Run our own benchmark.**

## Common mistakes in existing projects

- One prompt scoring the whole interview with vague traits like confidence, attitude or culture fit, and no evidence.
- Scoring how someone speaks (filler words, hedging), which penalises non-native and nervous speakers.
- Letting the LLM control interview state through free text, so coverage of the plan isn't guaranteed.
- Proctoring that only warns the candidate, or blocks too aggressively.
- No evaluation harness for how the interviewer behaves or how well the scorer is calibrated.
