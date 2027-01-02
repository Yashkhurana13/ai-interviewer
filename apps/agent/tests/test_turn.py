"""Turn entry proof with only model and audio transport edges replaced.
New; closest test_controller.py: it never runs answer-to-playback routing.
Credible regressions: bypassed gates, unlimited crosses, lost heard evidence,
provider hangs and invalid actions. No test-only production seams.
"""
import asyncio
from datetime import datetime, timedelta, timezone


from interviewer import clock
from interviewer.session import Session
from interviewer.providers.mocks import Summariser
from test_controller import dispatch

ANSWER = 'I built a distributed system with caching and retries and improved throughput by measuring latency across all of our services.'


class Model:
    def __init__(self, step='CONTINUE', fail=None):
        self.step, self.fail, self.calls = step, fail, []

    async def complete(self, role, messages, *, max_tokens):
        import json
        from interviewer.providers.llm import Result
        self.calls.append((role, messages, []))
        if role == self.fail:
            raise TimeoutError()
        return Result(text=json.dumps(dict(step=self.step, reply='What did you implement yourself?')),
                      provider='mock', input_tokens=10, output_tokens=5, usd=0)


class Audio:
    def __init__(self, prefix=None):
        self.prefix = prefix
        self.spoken = []

    async def speak(self, text):
        from interviewer.turn import Heard
        self.spoken.append(text)
        return Heard(self.prefix if self.prefix is not None else text,
                     clock.utcnow(), clock.utcnow(), self.prefix is not None)


def setup(tmp_path, monkeypatch):
    now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(clock, 'utcnow', lambda: now)
    return Session(dispatch(), tmp_path, Summariser())


def test_answer_preserves_only_heard_text(tmp_path, monkeypatch):
    """Extend former cross-budget case: the new step test owns budget; this
    case still owns interruption evidence, which provider JSON cannot prove.
    """
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        model, audio = Model(), Audio(prefix='What')
        try:
            await Turn(session, model, audio).answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert session.memory.transcript[-1]['text'] == 'What'
            assert session.memory.transcript[-1]['interrupted']
            assert len(session.memory.transcript) == 2
        finally:
            await session.drain()
    asyncio.run(run())


def test_time_gate_and_pause_stay_owned_by_code(tmp_path, monkeypatch):
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        model, audio = Model(), Audio()
        turn = Turn(session, model, audio)
        try:
            session.disconnect()
            await turn.answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert not model.calls and not session.memory.transcript
            session.rejoin()
            now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc) + timedelta(seconds=91)
            monkeypatch.setattr(clock, 'utcnow', lambda: now)
            await turn.answer(ANSWER, now, now)
            assert [c[0] for c in model.calls] == ['talker']
            assert session.plan.current['id'] == 't2'
            assert 'next_topic' in model.calls[0][1][-1]['content']
        finally:
            await session.drain()
    asyncio.run(run())
