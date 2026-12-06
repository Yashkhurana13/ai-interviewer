# Discovery

Notes from talking with the client, before anything is built. They ship as fixes.

This is the owner's own product, so there is no outside client yet. The sources are the owner's
draft design and an open-source survey, both in `docs/context/`:

- `docs/context/2026-12-06-ai-interviewer-design.md` (draft design, not yet approved)
- `docs/context/2026-12-06-open-source-ai-interviewers.md` (open-source research)

Points marked `(assumed)` are defaults no one has confirmed yet.

## Problems

### Round-1 engineering screens eat interviewer time
- Job: screen engineering applicants in a first round covering technical questions, a discussion of past projects, and communication.
- Workaround: an engineer or recruiter runs a live call per candidate and writes up notes by hand.
- Cost: about 45 minutes of an engineer's or recruiter's time per candidate, plus the write-up (owner's estimate, design section 1). Rate per hour: unknown.
- Who feels it: recruiters and hiring managers; the engineers pulled into screening.
- How often: once per applicant who passes the resume filter. Volume per role: unknown.
- Evidence: the owner's own account in the draft design. No recruiter has been interviewed yet: unknown beyond that.

### Recruiters can't trust AI screening scores
- Job: decide whether to move a candidate to round 2 from a screen they did not attend.
- Workaround: existing AI interviewers give one vague score (confidence, attitude, culture fit) with no evidence, so the recruiter re-watches or re-interviews.
- Cost: unknown.
- Who feels it: recruiters; candidates marked down for accent or nervousness.
- How often: every AI-screened candidate.
- Evidence: open-source survey, "Common mistakes in existing projects" (FoloUp, Aural, Prepwise score traits with no evidence). No recruiter has confirmed it: unknown beyond that.

## Stakeholders

- Owner: builds the product, acts as the recruiter in v1, and signs off.
- Volunteer candidates: batchmates, friends and colleagues who take mock interviews in v1.
- Human raters: experienced engineers the owner knows, who score mock interviews with the same rubric for the agreement test.

## Words they use

- Round 1: the first screening interview for an engineering hire.
- Role: a job opening with its job description, seniority and interview length.
- Interview plan: competencies, topics, section timing and rubric for a role, approved by a recruiter.
- Rubric: what a 1, 3 and 5 look like for each competency.
- Scorecard: per-area scores with transcript evidence, a recommendation, integrity flags, the recording and transcript.
- Integrity flag: a proctoring signal for a human to review; never part of a score.
- Project deep-dive: questions on projects from the candidate's resume.
- Strong yes / Maybe / No: the three recommendations.

## Customer call script

There is no outside customer. Before the first demo, the owner answers the open topics on the
brief's Answers list, one at a time.

## Decisions the client approved

None yet. Proposed records, waiting for the owner's confirmation:

- `docs/decisions/0001-stage-plan.md`
- `docs/decisions/0002-cascaded-voice-pipeline.md`
- `docs/decisions/0003-server-owned-interview-state.md`
- `docs/decisions/0004-scores-from-answer-content-only.md`
- `docs/decisions/0005-v1-volunteers-only.md`
- `docs/decisions/0006-web-and-data-stack.md`

## Gaps and contradictions

- The problem cards rest on the owner's estimate, not on recruiter interviews. Talking to two or three recruiters or hiring engineers would confirm the 45-minute cost and the trust problem.
- Forge's usual first demo is a browser-only prototype with sample data. This product's biggest risk is the live voice loop (latency, barge-in, Indian-English speech-to-text), which a sample-data prototype cannot show. The owner should decide whether the first demo is a canvas of the screens, a thin real voice loop, or both.
- The design wants a provider benchmark on 30 to 60 minutes of recorded Indian-English interview audio. No such audio exists yet.
- The design leaves the auth library, hosting and deployment target open. Forge's default host is Mainline, a company platform; a personal project probably needs another host (assumed: decide when the first deploy story needs it).
- The repo's test command runs only `npm test`; the interviewer worker is Python, so the test command will need to cover both.

## Prototype notes

None yet.
