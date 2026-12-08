# Research: scheduling, capacity and recording for the AI interviewer

Date: 2026-12-08. Sources are primary only: official docs, GitHub source and READMEs, vendor pricing pages, and PyPI or Docker Hub metadata. Each claim carries a link. Labels used below:

- **[source]**: I read it in the project's source code, not in its docs. It may change between releases.
- **[unverified]**: I could not confirm it from a primary source.

Versions seen today: livekit-agents 1.9.1 (PyPI, 2026-12-02), livekit (Python rtc) 1.3.0, livekit-server image v1.13, egress image v1.15.

---

## Summary of key answers

1. **Don't start a container per interview.** LiveKit Agents is designed as a long-running worker ("agent server"). It registers with the LiveKit server over an outbound WebSocket and keeps pre-warmed idle processes. Each job (one room) runs in its own child process. Use **explicit dispatch**: set `agent_name` on the worker, then call `CreateDispatch` with the room name and JSON `metadata` (up to 512 KiB). The "5 minutes early" step becomes "create the room and dispatch the agent at T-5".
2. **Capacity is not capped by job count by default.** The worker reports load as a 0–1 value, by default average CPU, and stops taking jobs above `load_threshold` (default 0.7 in production). For a hard cap of 1–2 interviews, do both of these:
   - Supply a custom `load_fnc` (`active_jobs / MAX_CONCURRENT`).
   - Enforce the same cap at booking time in Postgres. This is the real guarantee, because LiveKit has no setting that caps the number of rooms.
3. **The Oracle Always Free Arm allowance is now 2 OCPU / 12 GB, not 4 / 24.** Oracle's Always Free page today says the A1 allowance is 1,500 OCPU-hours and 9,000 GB-hours a month, "equivalent to 2 OCPUs and 12 GB". On A1, 1 OCPU is 1 core, which is 1 vCPU. Two vCPUs are enough for LiveKit server plus an agent that uses cloud STT, LLM and TTS for 1–2 sessions. They are **not** enough for room-composite (Chrome) egress, which needs 2–6 CPUs per recording. All three components have arm64 builds.
4. **Recording on disconnect:** Egress has no pause or resume API.
   - **Participant egress** and **media-source egress** **end** when the recorded participant leaves the room.
   - **Room-composite** egress ends only when the room ends. While the candidate is gone it records a frame without them, so it doesn't pause.
   - To get "pause on drop, resume on rejoin", start a new egress each time the candidate connects. You get one file per connected stretch. Store every segment and stitch the files afterwards, or play them as a playlist.
5. **Reconnection:** A short network blip is a "resume" (ICE restart) and the server doesn't see the participant leave. A full reconnect looks like a leave followed by a rejoin.
   - The agent session closes on a client-initiated leave unless you set `close_on_disconnect=False`.
   - The room closes `departure_timeout` seconds after the last human leaves. The documented default is 20 s. Agents don't keep a room open.
   - Set a long `departure_timeout` and `empty_timeout`, and keep the candidate's identity the same, so the agent re-links when they rejoin.
6. **Scheduling on Vercel Hobby:**
   - Cron Jobs run once a day with ±59 min precision. That's useless here.
   - The new **Vercel Schedules (beta)** on Hobby always uses a 15-minute jitter window. That's also too coarse for "T-10 min" and "T-5 min".
   - Run the scheduler on the VM instead: a Python loop or a Postgres-backed queue (procrastinate, or pg-boss in Node) that polls Postgres.
   - Alternatively, hand the reminder to **Resend's `scheduled_at`**. You can schedule up to 30 days ahead.
7. **Email:**
   - Resend Free: 3,000 a month, capped at 100 a day.
   - Brevo Free: 300 a day.
   - SES: $0.10 per 1,000. New accounts start in a sandbox (verified recipients only, 200 a day) until AWS approves production access, with a response within 96 hours.
8. **Time zones:** Store instants as `timestamptz`, which Postgres stores in UTC. Store the candidate's IANA zone, taken from `Intl.DateTimeFormat().resolvedOptions().timeZone`. Render times in that zone, and put both local time and UTC in emails.

---

## 1. LiveKit Agents worker model

**Registration and dispatch**
- The agent code registers with LiveKit server as an "agent server" (formerly "worker") and waits for job requests. Dispatch is either explicit, through the AgentDispatchService API, or automatic when a user joins a room. LiveKit sends each job to one available server, and that server starts a new process for the job. ([lifecycle](https://docs.livekit.io/agents/server/lifecycle/))
- The worker opens an outbound WebSocket to LiveKit server, so it needs no public inbound port. The health check is on `:8081` by default. ([self-hosted deployment](https://docs.livekit.io/agents/ops/deployment/custom/))
- Setting `agent_name` turns on explicit dispatch: the agent no longer joins rooms automatically. You dispatch it either through the participant token or through `AgentDispatch.createDispatch`. It defaults to the `LIVEKIT_AGENT_NAME` env var. ([worker.py source](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/worker.py) [source]; [dispatch docs](https://docs.livekit.io/agents/server/agent-dispatch/))
- LiveKit recommends explicit dispatch for most applications. ([dispatch docs](https://docs.livekit.io/agents/server/agent-dispatch/))
- **API dispatch:** `create_dispatch(CreateAgentDispatchRequest(agent_name, room, metadata))`. If the room doesn't exist yet, dispatching creates it. The CLI equivalent is `lk dispatch create`. ([dispatch docs](https://docs.livekit.io/agents/server/agent-dispatch/))
- **Token dispatch:** add `RoomConfiguration(agents=[RoomAgentDispatch(agent_name, metadata)])` to the token. This dispatches only when the room is first created; if the room already exists, the token's dispatch is ignored. ([dispatch docs](https://docs.livekit.io/agents/server/agent-dispatch/))
- If no worker with a matching name is registered, LiveKit server logs "not dispatching agent job since no worker is available" and doesn't queue the job. ([server pkg/agent/client.go](https://github.com/livekit/livekit/blob/master/pkg/agent/client.go) [source])
- If an agent crashes, LiveKit detects it in about 15 s and dispatches a new agent, which starts with no memory of the conversation. ([LiveKit blog](https://livekit.com/blog/keep-your-agent-in-the-room-on-reconnect))

**Per-session data**
- The agent reads `ctx.job.metadata`, a free-form string you set in the dispatch request. Parse it as JSON. The limit is 512 KiB; for larger data, pass an ID and fetch the data. ([job docs](https://docs.livekit.io/agents/server/job/))
- So pass `{interview_id, ends_at, ...}` and let the agent fetch the job description, system prompt and resume from the web app's API. Alternatively, inline them if they fit well under 512 KiB.

**Concurrency, load and prewarm** ([options docs](https://docs.livekit.io/agents/server/options/); [worker.py](https://github.com/livekit/agents/blob/main/livekit-agents/livekit/agents/worker.py) [source])
- **Concurrency:** one worker process runs many jobs at once, one child process per job (`job_executor_type` PROCESS on Linux). LiveKit sets no fixed job limit; the load check below limits it.
- **Load:**
  - `load_fnc` returns a value from 0 to 1. The default is CPU utilization, sampled every 0.5 s and averaged over about 2.5 s.
  - `load_threshold` defaults to 0.7 in production and is disabled in dev mode.
  - At or above the threshold the worker reports `WS_FULL` and gets no new jobs.
- **Accepting requests:** `request_fnc` / `on_request` can accept or reject each job request. A rejected request goes to another worker.
- **Prewarm:** `prewarm_fnc` / `setup_fnc` runs once per process, for example to load VAD weights. `num_idle_processes` keeps that many warm processes. The default is ceil(CPU count), or `min(..., 4)` in the options dataclass, and 0 in dev. `initialize_process_timeout` defaults to 10 s. `AgentSession` also prewarms its STT, LLM and TTS connections.
- **Memory guards:** `job_memory_warn_mb` defaults to 1000. `job_memory_limit_mb` defaults to 0 (off); when set, a job that goes over it is killed.
- **Shutdown and drain:**
  - On SIGTERM the worker drains: it takes no new jobs and lets running jobs finish, up to `drain_timeout` (default one hour).
  - `shutdown_process_timeout` defaults to 10 s.
  - For voice apps, LiveKit suggests a grace period of 10+ minutes.
- **Isolation:** a crashed job doesn't affect other jobs. If the worker itself crashes, all its jobs end. ([self-hosted deployment](https://docs.livekit.io/agents/ops/deployment/custom/))

**Cold start and resource needs**
- No official cold-start time was found **[unverified]**. Warm idle processes are LiveKit's mechanism for avoiding a cold start per job.
- Sizing starting point: 4 cores and 8 GB per agent server handles **10–25 concurrent jobs**. In LiveKit's load test, 30 agents on 4 cores / 8 GB peaked at about 3.8 cores and 2.8 GB, with Silero VAD and no turn detector or noise cancellation. ([self-hosted deployment](https://docs.livekit.io/agents/ops/deployment/custom/))
- The local `v1-mini` turn detector uses about 310–340 MB per loaded copy. On Linux it is preloaded once in a shared parent process. Use compute-optimized instances rather than burstable ones. ([turn detector](https://docs.livekit.io/agents/build/turns/turn-detector/))

**Arm availability**
- `livekit` (rtc) ships `manylinux_2_28_aarch64` wheels.
- `livekit-agents` and the plugins are pure Python.
- `onnxruntime` ships aarch64 wheels.
- Sources: [PyPI livekit](https://pypi.org/project/livekit/), [PyPI livekit-agents](https://pypi.org/project/livekit-agents/), [PyPI onnxruntime](https://pypi.org/project/onnxruntime/).

**Per-interview container or warm pool?** The docs describe a long-running agent server that scales by adding servers and is load-balanced by LiveKit. They never describe starting an agent per session. ([lifecycle](https://docs.livekit.io/agents/server/lifecycle/), [self-hosted deployment](https://docs.livekit.io/agents/ops/deployment/custom/)) A per-interview container would add the image and process startup time and gain nothing at 1–2 sessions.

## 2. Capacity limiting and sizing

**How to cap concurrent sessions**
- **Agent side:** a custom `load_fnc` returning `len(active_jobs)/MAX_CONCURRENT`. With `load_threshold` at or below 1, a full worker refuses new jobs. Alternatively, `request_fnc` can reject requests over the cap. ([options docs](https://docs.livekit.io/agents/server/options/))
  - A refused dispatch is not queued, so a refusal means that interview gets no agent. Treat this only as a safety net. ([server client.go](https://github.com/livekit/livekit/blob/master/pkg/agent/client.go) [source])
- **LiveKit server side:** there is no setting that caps the number of rooms. `room.max_participants` caps participants per room; 0 means no limit. `limit.num_tracks` defaults to 400 tracks per CPU, up to 8,000. ([config-sample.yaml](https://github.com/livekit/livekit/blob/master/config-sample.yaml))
- **Application side (the real cap):** when booking, count booked slots whose `[start, end)` overlaps the requested slot. Allow the booking only while the count is below `MAX_CONCURRENT_INTERVIEWS`, inside a transaction. An exclusion or advisory-lock pattern avoids races. This is my design inference, not a LiveKit feature.

**Sizing**
- **LiveKit server:** scale is "bound by CPU and bandwidth", and compute-optimized instances are recommended. In Docker, use host networking. No per-participant RAM or CPU figure is published **[unverified]**. Ports: 7880 (signal), 7881 (TCP), UDP 50000–60000, and optionally TURN on 5349 or 443. Redis is "recommended for production". ([deployment](https://docs.livekit.io/home/self-hosting/deployment/))
- **Agent:** see section 1. With cloud STT, LLM and TTS, the local cost is mainly VAD, the turn detector and audio handling. One or two sessions are well under one core by LiveKit's 10–25 jobs per 4 cores rule.
- **Egress** ([self-hosting egress](https://docs.livekit.io/home/self-hosting/egress/); [egress README](https://github.com/livekit/egress); [service.go](https://github.com/livekit/egress/blob/main/pkg/config/service.go) and [monitor.go](https://github.com/livekit/egress/blob/main/pkg/stats/monitor.go) [source]):
  - Redis is **required**, and must be the same Redis the LiveKit server uses.
  - The docs recommend at least 4 CPU and 4 GB per instance.
  - **Room composite** runs Chrome, GStreamer and PulseAudio and uses 2–6 CPUs. Each instance records one room at a time.
  - **Track egress** without transcoding is light: hundreds can run per instance.
  - Built-in CPU cost defaults [source]:

    | Egress type | CPU cost |
    |---|---|
    | room composite | 4 |
    | web | 4 |
    | participant | 2 |
    | track composite | 1 |
    | track | 0.5 |
    | audio-only room composite | 1 |

    `max_cpu_utilization` defaults to 0.8. All of these can be overridden under `cpu_cost:` in the config.
  - **Admission check** [source]: with no egress running, the available CPU is the full core count. Otherwise it is `cores × 0.8 − used − pending`. An egress is accepted only if its cost fits. The check counts only egress's own processes, not the agent's or the server's.
  - **Media-source egress** (the new `StartEgress` with `media`) is costed by what it records:

    | Recording | Charged as |
    |---|---|
    | `participant_video` plus audio | participant (2) |
    | a single video track | track composite (1) |
    | audio only | SDK-audio composite (1 by default) |
    | `PASSTHROUGH` preset | track (0.5) |

**Can the Oracle Always Free VM run it all?**
- Oracle's page today: Always Free A1 is 1,500 OCPU-hours and 9,000 GB-hours a month, "equivalent to 2 OCPUs and 12 GB". ([Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm))
- The instance must be in the home region. Storage is 200 GB of block storage and outbound transfer is 10 TB a month.
- **Idle reclamation:** Oracle may reclaim an instance that is idle over 7 days: CPU p95 under 20%, network under 20%, and memory under 20% (A1 only).
- 1 A1 OCPU = 1 core = 1 vCPU. ([OCI compute shapes](https://docs.oracle.com/en-us/iaas/Content/Compute/References/computeshapes.htm))
- **This contradicts the 4 OCPU / 24 GB assumption in our plan.** Check what the console actually allows on our tenancy.
- **Verdict for 2 vCPU / 12 GB** (my inference from the figures above):
  - Fine: LiveKit server, Redis, the agent worker with 1–2 cloud-model sessions, and track or audio-only egress.
  - Not viable: room composite (cost 4 against 2 cores; Chrome).
  - Participant egress (cost 2) fits for one recording at a time. A second concurrent one needs a lowered `participant_cpu_cost`, and video transcoding would then compete with the agent for 2 cores.
  - Track (passthrough) egress is the safe choice.
- **Arm images:** `livekit/livekit-server` and `livekit/egress` both publish `amd64` and `arm64` images (Docker Hub tags `v1.13` and `v1.15`). ([livekit-server tags](https://hub.docker.com/r/livekit/livekit-server/tags), [egress tags](https://hub.docker.com/r/livekit/egress/tags))
  - The egress Dockerfile installs Chrome per `TARGETPLATFORM`. ([Dockerfile](https://github.com/livekit/egress/blob/main/build/egress/Dockerfile) [source])

## 3. Recording behaviour on disconnect

**What each egress type does**
- **Participant egress:** joins the room and waits for the participant. It starts recording when their audio or video is published, handles mute and unpublish, and **stops when the participant leaves the room**. ([participant egress docs](https://docs.livekit.io/home/egress/participant/))
  - In the source, participant egress ends on `ParticipantDisconnected` for its identity. ([sdk.go](https://github.com/livekit/egress/blob/main/pkg/pipeline/source/sdk.go) [source])
- **Media-source egress** (`StartEgress` with `media.participant_video` and/or audio routes): ends when the source identity disconnects and has not already rejoined. It ignores disconnects seen while egress itself is reconnecting. ([sdk.go](https://github.com/livekit/egress/blob/main/pkg/pipeline/source/sdk.go) [source])
  - Audio routes can match by `participant_identity` or `participant_kind`, and can map to left, right or both channels. ([livekit_egress.proto](https://github.com/livekit/protocol/blob/main/protobufs/livekit_egress.proto) [source])
  - So one file could hold the candidate's video plus the candidate's and the agent's audio, without Chrome. That route's end and resume behaviour on Arm is **[unverified]** in practice.
- **Room composite (template):** "stops automatically when the room ends". ([egress overview](https://docs.livekit.io/home/egress/overview/))
  - If the room stays open while the candidate is away, it keeps recording without them: no pause, one file.
  - It costs 4 CPUs (see above).
- **No pause or resume API:** the Egress service exposes only `StartEgress`, `UpdateLayout`, `UpdateStream`, `ListEgress` and `StopEgress`, plus the legacy start RPCs. ([livekit_egress.proto](https://github.com/livekit/protocol/blob/main/protobufs/livekit_egress.proto) [source])
- **Implication:** to pause on drop and resume on rejoin, start a new egress on every `participant_joined` for the candidate and let it end on leave. Each connection produces its own file (`FileInfo{filename, started_at, ended_at, duration, size, location}`). Stitch the files afterwards, for example with an ffmpeg concat job on the VM, or keep them as an ordered list of segments. ([proto](https://github.com/livekit/protocol/blob/main/protobufs/livekit_egress.proto))
  - HLS segment output (`segment_outputs`) is another option, but it is still one egress per connection.

**Formats and storage**
- **README output table:**
  - Track composite: MP4, OGG and HLS.
  - Track egress: MP4, OGG and WebM.
  - Passthrough (one video track, no transcoding): MP4 or WebM only, and it can't be combined with other outputs.
  - Sources: [egress README](https://github.com/livekit/egress), [outputs docs](https://docs.livekit.io/home/egress/outputs/).
- **S3 upload:** set `endpoint` (https), `force_path_style: true` for non-AWS storage, `bucket`, `access_key` and `secret`. Cloudflare R2 is listed as compatible. ([outputs docs](https://docs.livekit.io/home/egress/outputs/))
- **Filename templates:** `{room_name}`, `{time}`, `{publisher_identity}` and others. Which ones work depends on the egress type. ([outputs docs](https://docs.livekit.io/home/egress/outputs/))
- Egress retries uploads; `max_retries` defaults to 3. ([egress README](https://github.com/livekit/egress))

**Webhook for the file pointer**
- LiveKit server sends `egress_started`, `egress_updated` and `egress_ended`, plus `participant_joined`, `participant_left`, `room_finished` and others.
- Configure them under `webhook: {api_key, urls}`. Webhooks can also be set per egress request.
- Each request is a POST signed with a JWT in `Authorization` that carries a sha256 of the body. Verify it with `WebhookReceiver` against the raw body.
- Delivery is retried but **not guaranteed**.
- Agent-job webhooks exist only on LiveKit Cloud.
- Source: [webhooks](https://docs.livekit.io/home/server/webhooks/).
- So on `egress_ended`, store `file_results[].location` and `filename`. Also reconcile with `ListEgress` in case a webhook is lost.

## 4. Reconnection and the session clock

**Client side** ([connect docs](https://docs.livekit.io/home/client/connect/))
- A network change usually triggers a **resume**: the signal reconnects and ICE restarts, and the server doesn't see a leave.
- If that fails, the client does a **full reconnect**. LiveKit says this is the same as everyone leaving and coming back. The client gets `ParticipantDisconnected` for others, then `Reconnecting`, `Reconnected` and `ParticipantConnected`.
- A client that exits without `disconnect()` is removed after 15 s.
- The client retry duration is not documented **[unverified]**.

**Room timeouts** ([config-sample.yaml](https://github.com/livekit/livekit/blob/master/config-sample.yaml); [LiveKit blog](https://livekit.com/blog/keep-your-agent-in-the-room-on-reconnect))
- `empty_timeout`: seconds the room stays open if no one ever joins. The sample value is 300.
- `departure_timeout`: seconds the room stays open after everyone leaves. The sample and the blog give 20 s as the default.
- Both can be set per room through `CreateRoom` or `RoomConfiguration` in the token.
- Both count humans only. Agents don't keep a room open; after `departure_timeout`, any remaining agents are disconnected.

**Agent session** ([room_io reference](https://docs.livekit.io/reference/python/livekit/agents/voice/room_io/index.html); [LiveKit blog](https://livekit.com/blog/keep-your-agent-in-the-room-on-reconnect); [job docs](https://docs.livekit.io/agents/server/job/))
- **`close_on_disconnect`:** `RoomOptions.close_on_disconnect` defaults to `True`. The session closes when the linked participant leaves with `CLIENT_INITIATED`, `ROOM_DELETED` or `USER_REJECTED`. A tab close or refresh is client-initiated.
- **Surviving a reconnect:** set it to `False`, set `participant_identity` (or reuse the same identity), and use a long `departure_timeout`. `RoomIO` re-links to the participant when they rejoin, and `ChatContext` keeps the conversation as long as the session stays open.
- **How the job ends:** the job runs until all standard and SIP participants leave or you shut it down.
  - `session.shutdown(drain=True)` ends gracefully. `ctx.delete_room()` or `delete_room_on_close=True` removes everyone.
  - `ctx.add_shutdown_callback` is the place to persist state.
- **Inactivity:** `user_away_timeout` plus the `user_state_changed` event can end an abandoned session.

**Keeping the 45-minute clock on the server** (design inference; no built-in max-duration setting found **[unverified]**)
- Compute `ends_at = scheduled_start + SESSION_MINUTES` in the web app and pass it in the dispatch metadata.
- In the agent, run an asyncio timer to `ends_at`, say a closing line, call `session.shutdown(drain=True)`, then delete the room.
- As a backstop, the VM scheduler calls `RoomService.DeleteRoom` at `ends_at` plus a small grace period.
- Deleting the room disconnects everyone and ends the room's egress. ([job docs](https://docs.livekit.io/agents/server/job/))
- Set the token TTL to end near `ends_at`. Mint the join token only once `now >= scheduled_start`, so the Start button can't work early.

## 5. Scheduled jobs and email

**Vercel Hobby**
- **Cron Jobs:** at most once a day, fired anywhere within the hour (±59 min). Cron Jobs are now legacy. ([cron usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing))
- **Vercel Schedules (beta, all plans):** supports one-off dynamic schedules created at runtime, with a queue-topic target and a payload. ([schedules](https://vercel.com/docs/schedules))
- **Schedules limits on Hobby:**
  - The jitter window is **always 15 minutes** and cron runs at most every 15 minutes.
  - 500 dynamic schedules created and 5,000 runs per billing period.
  - 1,000 schedules per team, 16 KB payload.
  - Source: [schedules limits](https://vercel.com/docs/schedules/limits).
- Fifteen minutes of jitter can't hit T-10 or T-5, so neither option works for these triggers on Hobby.

**On the VM (recommended)**
- A small always-on loop that polls Postgres every ~15–30 s and claims due rows with `FOR UPDATE SKIP LOCKED` meets both triggers. Library options:
  - [procrastinate](https://github.com/procrastinate-org/procrastinate): a Postgres task queue for Python with deferred and periodic tasks and locks.
  - [pg-boss](https://github.com/timgit/pg-boss): Node, uses SKIP LOCKED, has cron and deferral.
- A bonus: this steady work also helps keep the VM above Oracle's idle-reclamation thresholds. (Inference: idle reclamation needs CPU, network and memory all under 20%.)

**Hand the reminder to the email provider**
- Resend's `scheduled_at` (ISO 8601) schedules a send up to 30 days ahead. You can reschedule with `PATCH /emails/{id}` and cancel with `POST /emails/{id}/cancel`.
- It works through the API only, not SMTP. Availability on the free plan isn't stated **[unverified]**.
- Source: [Resend schedule email](https://resend.com/docs/dashboard/emails/schedule-email).

**Email free tiers**

| Provider | Free allowance | Notes |
|---|---|---|
| Resend | 3,000/month, **100/day**, 3 domains ([pricing](https://resend.com/pricing)) | Scheduled send via API |
| Brevo | 300/day (~9,000/month), API and webhooks included ([transactional email page](https://www.brevo.com/products/transactional-email/)) | New accounts need approval before sending; the pricing page didn't load, so figures come from Brevo product pages |
| Amazon SES | $0.10 per 1,000 emails; new accounts get up to $200 of AWS Free Tier credits ([SES pricing](https://aws.amazon.com/ses/pricing/)) | Sandbox: only verified recipients, 200 per 24 h, 1/s, until production access is approved (response within 96 h) ([SES sandbox](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html)) |

## 6. Time zones

- Store slot instants as `timestamptz`. Postgres stores all zone-aware values in UTC, converts its input to UTC and does **not** keep the original zone. Output is shown in the session `TimeZone` or with `AT TIME ZONE`. ([PostgreSQL datatype-datetime](https://www.postgresql.org/docs/current/datatype-datetime.html))
- Because the original zone is lost, store the candidate's IANA zone in its own column. Capture it with `Intl.DateTimeFormat().resolvedOptions().timeZone`, which returns the runtime's IANA zone, for example "Asia/Kolkata". ([MDN resolvedOptions](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/resolvedOptions))
- Render times in that zone with `Intl.DateTimeFormat(..., {timeZone})`. In emails, show the local time with the zone name plus UTC, because email is rendered server-side and doesn't know the reader's zone. That last point is my inference.
- Keep all server logic in UTC: capacity overlap checks, T-10 and T-5 triggers, and `ends_at`.

---

## Implications for our design

1. **Use a warm worker pool, not a container per interview.**
   - Run one `livekit-agents` worker process, as a systemd or Docker service on the VM, with `agent_name="interviewer"` and `num_idle_processes=1` or 2.
   - Use explicit dispatch only.
   - The "start container 5 minutes early" step becomes: **at T-5, create the room with timeouts and call `CreateDispatch(agent_name, room, metadata)`**.
   - The agent's prewarmed process is ready within seconds. The 5-minute lead time covers fetching the job description, prompt and resume and opening the STT, LLM and TTS connections.
2. **Dispatch metadata:** `{interview_id, candidate_identity, scheduled_start, ends_at, api_base}` as JSON. The agent fetches the job description, system prompt and resume from the web app with a per-interview token. Inline them instead only if they are well under 512 KiB.
3. **Capacity:**
   - Use `MAX_CONCURRENT_INTERVIEWS` (env, default 1 on a 2-vCPU VM).
   - **Primary guard:** the booking transaction in Postgres refuses overlapping slots at the cap.
   - **Secondary guard:** a custom `load_fnc = active_jobs / MAX` with `load_threshold=1.0`. Confirm a threshold of exactly 1.0 is accepted; the code rejects values above 1 in production.
   - Keep the 0.7 CPU threshold in mind if you keep the default `load_fnc`.
4. **VM sizing:**
   - Plan for **2 OCPU / 12 GB** unless the console shows more.
   - Run LiveKit server with host networking, Redis, egress and the agent.
   - Avoid room-composite egress.
5. **Recording on disconnect:**
   - Use **one egress per candidate connection**. Options:
     - a participant egress for `candidate_identity`;
     - track egress for the candidate's camera and mic;
     - a media-source egress with `participant_video=candidate` plus audio routes for the candidate and the agent, if we also want the agent's voice.
   - Start it from the web app when the `participant_joined` webhook arrives for the candidate. Each egress ends by itself when the candidate leaves.
   - On `egress_ended`, insert a `recording_segment` row with `location`, `started_at`, `ended_at` and `size`.
   - After the interview, an optional VM job concatenates the segments into one R2 object and stores that as the canonical pointer.
   - This matches "pause on drop, resume on rejoin" without any pause API.
   - Prototype this on Arm first: CPU cost, the `participant_cpu_cost` override, and the media-source audio-route mix.
6. **Reconnect:**
   - Set `close_on_disconnect=False` and a fixed `participant_identity`.
   - Set room `departure_timeout` to roughly the time left in the session, or at least several minutes.
   - Set `empty_timeout` to at least 5 minutes plus a no-show grace period, because the room is created at T-5.
   - The agent enforces `ends_at` on its own timer. The VM scheduler deletes the room at `ends_at` plus a grace period as a backstop.
   - Late joiners get no extra time.
7. **Scheduler:**
   - Run a Postgres-polling job runner on the VM, either Python (procrastinate or a plain loop with `SKIP LOCKED`) or Node (pg-boss). It does three jobs:
     - **T-10**: send the reminder email;
     - **T-5**: create the room and dispatch the agent;
     - **end**: delete the room and finalize.
   - Vercel Cron and Schedules on Hobby are too coarse.
8. **Email:**
   - Start with **Resend** for a small pilot (100 a day is enough for 1–2 concurrent interviews).
   - Optionally use `scheduled_at` for the reminder, so it still goes out if the VM scheduler is down.
   - Move to SES ($0.10 per 1,000, after leaving the sandbox) or Brevo (300 a day) if volume grows.
9. **Time:** store `timestamptz` (UTC) plus `candidate_timezone` (IANA). Show local time in the UI and in emails, with UTC as well in emails.

## Open questions / not found

- **Oracle allowance:** the official page says 2 OCPU / 12 GB. Confirm on the console what our tenancy can provision, and whether Arm capacity is available in the Indian home region. Capacity is not documented.
- **Cold start:** no official figure for prewarmed-process time to agent-in-room. Measure it.
- **Server sizing:** no official per-participant CPU or RAM figure for LiveKit server.
- **Arm performance:** egress CPU cost on Ampere for participant or media-source transcoding of one 720p stream is not published. Measure it with `prometheus_port` and the `livekit_egress_available` metric.
- **Short resume:** whether a short ICE-restart resume, with no server-side leave, causes any gap or split in participant egress. The source suggests no split, because no disconnect event fires **[unverified]**.
- **Max session duration:** whether LiveKit Agents offers a built-in maximum session duration. None was found; use our own timer.
- **Max participants:** whether `max_participants` counts egress and agent participants. Not documented.
- **Client retries:** the client SDK's full-reconnect retry count and duration are not documented on the connect page.
- **Brevo:** the pricing page didn't load for verification. Figures come from Brevo product pages.
- **Resend:** whether `scheduled_at` is available on the free plan is not stated.
- **Dispatch timing:** whether a dispatch made at T-5 to an empty room, with a long `empty_timeout`, keeps the agent waiting reliably until the candidate joins. The docs imply it does, since the room doesn't close until `empty_timeout`, but this should be tested.
