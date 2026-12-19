"""Turn entry proof with only model and audio transport edges replaced.
New; closest test_controller.py: it never runs answer-to-playback routing.
Credible regressions: bypassed gates, unlimited crosses, lost heard evidence,
provider hangs and unsafe tool execution. No test-only production seams.
"""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from interviewer import clock
from interviewer.session import Session
from interviewer.providers.mocks import Summariser
from test_controller import dispatch

ANSWER = 'I built a distributed system with caching and retries and improved throughput by measuring latency across all of our services.'


class Model:
    def __init__(self, verdict='CROSS', fail=None, tool=None):
        self.verdict, self.fail, self.tool = verdict, fail, tool
        self.calls = []

    async def complete(self, role, messages, *, tools, max_tokens):
        from interviewer.providers.llm import Result
        self.calls.append((role, messages, tools))
        if role == self.fail:
            raise TimeoutError()
        text = {'judge': self.verdict, 'frontier': 'What measurement supports your throughput claim?',
                'talker': 'What did you implement yourself?'}[role]
        return Result(text=text, tool=self.tool if role == 'talker' else None,
                      provider='mock', input_tokens=10, output_tokens=5, usd=0)


class Audio:
    def __init__(self, prefix=None):
        self.prefix = prefix
        self.clips, self.spoken = [], []

    async def play_clip(self, path):
        import wave
        with wave.open(str(path)) as wav:
            assert wav.getnframes() > 0
        self.clips.append(path)

    async def speak(self, text):
        from interviewer.turn import Heard
        self.spoken.append(text)
        return Heard(self.prefix if self.prefix is not None else text,
                     clock.utcnow(), clock.utcnow(), self.prefix is not None)


def setup(tmp_path, monkeypatch):
    now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
    monkeypatch.setattr(clock, 'utcnow', lambda: now)
    return Session(dispatch(), tmp_path, Summariser())


def test_answer_to_heard_transcript_and_cross_budget(tmp_path, monkeypatch):
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        model, audio = Model(), Audio(prefix='What')
        turn = Turn(session, model, audio)
        try:
            for _ in range(4):
                await turn.answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert [c[0] for c in model.calls].count('frontier') == 3
            assert model.calls[-1][0] == 'talker'
            assert session.plan.cross_used == 3
            assert all(x['text'] == 'What' and x['interrupted']
                       for x in session.memory.transcript if x['speaker'] == 'ai')
            assert len(session.memory.transcript) == 8  # No acknowledgement lines.
            assert all(a != b for a, b in zip(audio.clips, audio.clips[1:]))
            assert all(u['provider'] == 'mock' for u in session.usage)
        finally:
            await session.drain()
    asyncio.run(run())


@pytest.mark.parametrize('verdict,answer', [('NO', 'okay'), ('NO_IDEA', ANSWER), ('NO', ANSWER)])
def test_short_answers_and_no_idea_take_talker_path(tmp_path, monkeypatch, verdict, answer):
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        model = Model(verdict)
        turn = Turn(session, model, Audio())
        try:
            await turn.answer(answer, clock.utcnow(), clock.utcnow())
            assert model.calls[-1][0] == 'talker'
            assert ('judge' in [c[0] for c in model.calls]) == (answer == ANSWER)
            if verdict == 'NO_IDEA':
                assert session.plan.struggling and session.plan.cross_budget == 0
                await turn.answer(ANSWER, clock.utcnow(), clock.utcnow())
                assert [c[0] for c in model.calls].count('judge') == 1
                assert 'kind_move_on' in model.calls[1][1][-1]['content']
        finally:
            await session.drain()
    asyncio.run(run())


@pytest.mark.parametrize('failure', ['judge', 'frontier', 'talker'])
def test_provider_timeouts_have_bounded_fallbacks(tmp_path, monkeypatch, failure):
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        audio, model = Audio(), Model(fail=failure)
        if failure == 'talker':
            model.verdict = 'NO'
        try:
            await Turn(session, model, audio).answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert audio.spoken[-1] == ('Sorry, could you say that once more?' if failure == 'talker'
                                        else 'What did you implement yourself?')
            assert any(e['type'] == 'warning' for e in session.events)
        finally:
            await session.drain()
    asyncio.run(run())


def test_clock_is_rechecked_after_model_and_before_speech(tmp_path, monkeypatch):
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        class SlowModel(Model):
            async def complete(self, role, messages, **kwargs):
                result = await super().complete(role, messages, **kwargs)
                if role == 'judge':
                    monkeypatch.setattr(clock, 'utcnow', lambda: session.clock.end_at)
                return result
        audio, model = Audio(), SlowModel()
        try:
            await Turn(session, model, audio).answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert not audio.spoken
            assert session.end_status == 'Completed'
            assert [c[0] for c in model.calls] == ['judge']
        finally:
            await session.drain()
    asyncio.run(run())


def test_time_gate_skips_judge_and_paused_turns_do_not_capture(tmp_path, monkeypatch):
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


def test_hung_judge_is_cancelled_before_talker_fallback(tmp_path, monkeypatch):
    """New; closest test_provider_timeouts_have_bounded_fallbacks: a provider
    raising TimeoutError cannot prove that our own deadline cancels a hang.
    """
    async def run():
        import interviewer.turn as turns
        session = setup(tmp_path, monkeypatch)
        cancelled = asyncio.Event()
        class HungJudge(Model):
            async def complete(self, role, messages, **kwargs):
                if role == 'judge':
                    try:
                        await asyncio.Event().wait()
                    finally:
                        cancelled.set()
                return await super().complete(role, messages, **kwargs)
        monkeypatch.setattr(turns, 'TIMEOUTS', {'judge': .001, 'frontier': 4, 'talker': 4})
        audio = Audio()
        try:
            await asyncio.wait_for(turns.Turn(session, HungJudge(), audio).answer(
                ANSWER, clock.utcnow(), clock.utcnow()), 1)
            assert cancelled.is_set()
            assert audio.spoken == ['What did you implement yourself?']
        finally:
            await session.drain()
    asyncio.run(run())


@pytest.mark.parametrize('tool,status,topic', [
    ({'name': 'end_topic', 'arguments': {}}, None, 't2'),
    ({'name': 'end_interview', 'arguments': {'reason': 'candidate_ended'}}, 'Left', None),
    ({'name': 'end_interview', 'arguments': {'reason': 'abuse'}}, 'Stopped', None),
])
def test_valid_talker_tools_apply_after_heard_reply(tmp_path, monkeypatch, tool, status, topic):
    """Extend this tool test to protect next-topic playback and answer attribution.
    A cursor-only transition skipped the opening but passed the old assertions.
    Model and audio edges alone are replaced; no production seam is needed.
    """
    async def run():
        import json
        from dataclasses import replace
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        opening = 'How did you validate the cache invalidation strategy?'
        session.plan.topics[1]['openingQuestion'] = opening

        class FinishingTalker(Model):
            async def complete(self, role, messages, **kwargs):
                result = await super().complete(role, messages, **kwargs)
                self.tool = None  # Only the first reply requests the transition.
                if role == 'talker' and json.loads(messages[-1]['content'])['mode'] == 'next_topic':
                    return replace(result, text=opening, tool=None)
                return result

        audio = Audio()
        turn = Turn(session, FinishingTalker('NO', tool=tool), audio)
        try:
            await turn.answer('okay', clock.utcnow(), clock.utcnow())
            assert session.end_status == status
            assert (session.plan.current['id'] if session.plan.current else None) == topic
            assert session.memory.transcript[1]['speaker'] == 'ai'
            assert session.memory.transcript[1]['topicId'] == 't1'
            if topic:
                assert audio.spoken == ['What did you implement yourself?', opening]
                assert session.memory.transcript[2]['text'] == opening
                assert session.memory.transcript[2]['topicId'] == topic
                await turn.answer('I compared cache entries with the source of truth.',
                                  clock.utcnow(), clock.utcnow())
                answer = session.memory.transcript[3]
                assert answer['speaker'] == 'candidate' and answer['topicId'] == topic
                assert answer['text'] == 'I compared cache entries with the source of truth.'
        finally:
            await session.drain()
    asyncio.run(run())


def test_closing_is_protected_and_persists_heard_closing(tmp_path, monkeypatch):
    """New; closest time_gate test: topic overruns cannot prove closing mode
    suppresses frontier and refuses topic advancement.
    """
    async def run():
        from interviewer.turn import Turn
        session = setup(tmp_path, monkeypatch)
        monkeypatch.setattr(clock, 'utcnow', lambda: session.clock.end_at - timedelta(seconds=290))
        model = Model(tool={'name': 'end_topic', 'arguments': {}})
        try:
            await Turn(session, model, Audio()).answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert [c[0] for c in model.calls] == ['talker']
            assert 'closing' in model.calls[0][1][-1]['content']
            assert session.plan.current['id'] == 't1'
            assert session.memory.transcript[-1]['kind'] == 'closing'
        finally:
            await session.drain()
    asyncio.run(run())
