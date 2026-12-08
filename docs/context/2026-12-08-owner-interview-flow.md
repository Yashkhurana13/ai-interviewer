# Owner's interview flow (Yash, 2026-12-08)

Stated by the owner in chat. To be committed to the repo as `docs/context/2026-12-08-owner-interview-flow.md` together with the architecture docs.

## Recruiter
1. Recruiter opens the website and creates a position/role (e.g. Backend, Frontend) and adds its job description (JD).
2. For a position, the recruiter adds a candidate's name and email for interview scheduling.

## Scheduling (capacity-driven)
3. The system emails the candidate a link to book an interview slot. Reason: manage container/deployment cost and many users.
4. Slots are offered according to server/container capacity: about 1 or 2 interviews at the same time. The number of concurrent interviews is set in env and changed per server.
5. The candidate opens the link, books a slot, and uploads their resume.

## Before the interview
6. 10 minutes before the slot, the system emails the candidate a reminder.
7. 5 minutes before the slot, the system starts the interview container and gives the agent the resume, the JD and the system prompt (the three starting inputs for the LLM).

## Interview
8. From the link, the candidate sees their name, the role, and a "Start interview" button. The button is enabled only once the scheduled time arrives.
9. The interview starts only at (or after) the scheduled time.
10. The session lasts 45 minutes for now (configurable in env), counted from the scheduled start time. Joining late does not extend it.
11. When the interview ends, show: "Thank you for the interview. We will share your score with the hiring team."

## Device check and recording
12. When the interview starts, the candidate first checks that the camera and microphone work, and grants the browser access to both.
13. Recording of the candidate's video and audio starts.
14. If the candidate disconnects mid-interview (closes the page or loses internet), recording pauses. When they come back and the interview resumes, recording starts again. Rejoining is allowed within the scheduled window.
15. When time runs out or the candidate ends the interview, the recording is saved. Confirmed by the owner: the video file goes to file storage (R2) and the database keeps a pointer to it plus its metadata (length, interview, pause points).

## Interview goal: human-like, not AI-like
16. The interview should feel like a human interviewer, not an AI:
    - ask questions based on the resume, and related questions
    - ask cross-questions (probe and challenge what the candidate said)
    - use fillers while the candidate is answering (e.g. "mm-hm", "right")

## Scoring
17. During the interview, keep a full transcript of both speakers (candidate and AI) with timestamps.
18. When the interview ends, make one LLM call over the whole transcript to produce the scoring.

## Voice pipeline structure
19. No voice-to-voice (speech-to-speech) models: they are too expensive (owner, 2026-12-08).
20. Use the three-step pipeline (speech-to-text, then a text LLM, then text-to-speech), tuned for speed with streaming. Providers are picked by a measured test where cost is a deciding factor alongside speed, naturalness and Indian-English accuracy.

## Next
The owner will walk through how the live interview is conducted (the main part) next.
