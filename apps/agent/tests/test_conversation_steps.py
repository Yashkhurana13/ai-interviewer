"""STORY: listen-and-respond.
Audit: protect one spoken reply, atomic topic movement, bounded recovery and
safe provider status at Turn.answer, with only model/audio edges replaced.
Regression: the old role split rejects JSON actions and repeats a prior probe.
New; closest test_turn.py: its function-call contract cannot prove the new JSON
wire format. Shared fixtures are reused; no production seam is added.
"""
import asyncio
import json

import pytest

from interviewer import clock
from interviewer.providers.llm import Result
from interviewer.turn import Turn
from test_turn import setup, Audio


class Replies:
    def __init__(self, *replies):
        self.replies = iter(replies)
        self.calls = []

    async def complete(self, role, messages, **kwargs):
        self.calls.append((role, json.loads(messages[-1]['content']), kwargs))
        reply = next(self.replies)
        if isinstance(reply, Exception):
            raise reply
        return Result(json.dumps(reply), 'gemini', 10, 20, 0)


def spoken(step='CONTINUE', reply='You mentioned caching. What did you measure?'):
    return dict(step=step, reply=reply)


@pytest.mark.parametrize('answer', ["I don't know", 'can you ask simple questions', 'That project is confidential', 'I measured latency across the cache'])
def test_every_answer_uses_one_structured_call(tmp_path, monkeypatch, answer):
    async def run():
        session = setup(tmp_path, monkeypatch)
        audio, model = Audio(), Replies(spoken())
        try:
            await Turn(session, model, audio).answer(answer, clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 1 and model.calls[0][0] == 'talker'
            assert audio.spoken == [spoken()['reply']]
            assert model.calls[0][1]['untrustedData']['answer'] == answer
            assert model.calls[0][1]['nextTopicQuestion'] == session.plan.topics[1]['openingQuestion']
            assert not model.calls[0][2].get('tools')
        finally:
            await session.drain()
    asyncio.run(run())


def test_easier_then_move_on_speaks_next_opening_in_one_call(tmp_path, monkeypatch):
    async def run():
        session = setup(tmp_path, monkeypatch)
        opening = session.plan.topics[1]['openingQuestion']
        model = Replies(spoken('EASIER', 'That part was unclear. What is a cache?'),
                        spoken('MOVE_ON', 'We can leave that topic. ' + opening))
        audio = Audio()
        try:
            turn = Turn(session, model, audio)
            await turn.answer("I don't know", clock.utcnow(), clock.utcnow())
            assert session.plan.struggling and session.plan.cross_budget == 0
            await turn.answer("I still don't know", clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 2
            assert session.plan.current['id'] == 't2'
            assert audio.spoken[-1].endswith(opening)
            assert session.memory.transcript[-1]['topicId'] == 't2'
            assert session.memory.transcript[-2]['topicId'] == 't1'
        finally:
            await session.drain()
    asyncio.run(run())


def test_follow_up_budget_and_end_require_spoken_words(tmp_path, monkeypatch):
    async def run():
        session = setup(tmp_path, monkeypatch)
        audio = Audio()
        model = Replies(*(spoken('FOLLOW_UP', f'You mentioned load. What happened at load level {n}?') for n in range(4)),
                        spoken('END', 'You want to stop. We can end the call here.'))
        try:
            turn = Turn(session, model, audio)
            for _ in range(4):
                await turn.answer('I tested load.', clock.utcnow(), clock.utcnow())
            assert session.plan.cross_used == 3
            assert [x['kind'] for x in session.memory.transcript if x['speaker'] == 'ai'] == ['cross'] * 3 + ['question']
            await turn.answer('Please stop the interview.', clock.utcnow(), clock.utcnow())
            assert session.end_status == 'Left'
            assert audio.spoken[-1] == 'You want to stop. We can end the call here.'
            assert len(model.calls) == 5
        finally:
            await session.drain()
    asyncio.run(run())


@pytest.mark.parametrize('invalid', [dict(step='END', reply=''), dict(step='DELETE', reply='Goodbye.'), dict(step='END'), dict(step='MOVE_ON', reply=9),
    spoken('END', 'Why did it fail? What changed?'),
    spoken(reply='What did you personally do to measure the latency of every single service in your entire distributed system under heavy load?')])
def test_invalid_action_cannot_advance_or_end_the_call(tmp_path, monkeypatch, invalid):
    async def run():
        session = setup(tmp_path, monkeypatch)
        model, audio = Replies(invalid, invalid), Audio()
        try:
            await Turn(session, model, audio).answer('okay', clock.utcnow(), clock.utcnow())
            assert session.plan.current['id'] == 't1' and session.end_status is None
            assert len(model.calls) == 2
            assert audio.spoken and not audio.spoken[0].startswith('{')
        finally:
            await session.drain()
    asyncio.run(run())


def test_repeated_question_and_failed_fallback_use_unasked_plan_question(tmp_path, monkeypatch, caplog):
    async def run():
        session = setup(tmp_path, monkeypatch)
        probe = session.plan.current['probes'][0]
        session.record('ai', 'You mentioned the cache. ' + probe, clock.utcnow(), clock.utcnow())
        model = Replies(spoken(reply='Thanks for explaining. ' + probe), OSError(429, 'private candidate text'))
        audio = Audio()
        try:
            await Turn(session, model, audio).answer('private candidate text', clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 2
            assert probe not in audio.spoken[-1]
            assert any(getattr(r, 'failureStatus', None) == 429 for r in caplog.records)
            assert all(getattr(r, 'role', None) == 'talker' for r in caplog.records if hasattr(r, 'failureReason'))
            assert 'private candidate text' not in caplog.text
        finally:
            await session.drain()
    asyncio.run(run())


def test_time_expiry_during_the_call_suppresses_playback(tmp_path, monkeypatch):
    async def run():
        session = setup(tmp_path, monkeypatch)
        class Expired(Replies):
            async def complete(self, *args, **kwargs):
                result = await super().complete(*args, **kwargs)
                monkeypatch.setattr(clock, 'utcnow', lambda: session.clock.end_at)
                return result
        model, audio = Expired(spoken('MOVE_ON')), Audio()
        try:
            await Turn(session, model, audio).answer('okay', clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 1 and not audio.spoken
            assert session.end_status == 'Completed'
        finally:
            await session.drain()
    asyncio.run(run())


def test_gemini_schema_reply_and_status_reach_the_spoken_turn(tmp_path, monkeypatch, caplog):
    """New; closest speech provider check: it never checks Gemini's request
    schema or real API-error adaptation. Fake only the Google network edge;
    retaining text-only generation would fail this delivery/status contract.
    """
    async def run():
        from google.genai import errors, models, types
        from interviewer.providers.gemini import Gemini
        session = setup(tmp_path, monkeypatch)
        gemini = Gemini({'talker': dict(model='test-model', usd_per_million_input=.25,
                                       usd_per_million_output=1.5)}, 'test-key')
        calls = []
        async def generate(*args, **kwargs):
            config = kwargs['config']
            calls.append(config)
            assert config.response_mime_type == 'application/json'
            schema = config.response_schema.model_dump(exclude_none=True) if hasattr(config.response_schema, 'model_dump') else config.response_schema
            assert set(schema['properties']) == {'step', 'reply'}
            assert schema['required'] == ['step', 'reply']
            assert 'minItems' not in json.dumps(schema) and 'maxItems' not in json.dumps(schema)
            assert not config.tools
            if len(calls) == 1:
                raise errors.ServerError(503, {'error': {'message': 'private candidate text', 'status': 'UNAVAILABLE'}})
            return types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(
                parts=[types.Part(text=json.dumps(spoken()))]))],
                usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=10, candidates_token_count=20))
        monkeypatch.setattr(models.AsyncModels, 'generate_content', generate)
        audio = Audio()
        try:
            await Turn(session, gemini, audio).answer('I measured caching.', clock.utcnow(), clock.utcnow())
            assert len(calls) == 2
            assert audio.spoken == [spoken()['reply']]
            assert any(getattr(r, 'failureStatus', None) == 503 for r in caplog.records)
            assert 'private candidate text' not in caplog.text
            assert session.usage[-1]['provider'] == 'gemini'
        finally:
            gemini.client.close()
            await session.drain()
    asyncio.run(run())


def test_clock_crossing_closing_uses_no_second_call(tmp_path, monkeypatch):
    """New; closest expiry test: closing is an earlier boundary, not call end.
    A late FOLLOW_UP must neither ask its question nor spend another call.
    """
    from datetime import timedelta
    async def run():
        session = setup(tmp_path, monkeypatch)
        class Closing(Replies):
            async def complete(self, *args, **kwargs):
                result = await super().complete(*args, **kwargs)
                monkeypatch.setattr(clock, 'utcnow', lambda: session.clock.end_at - timedelta(seconds=290))
                return result
        model, audio = Closing(spoken('FOLLOW_UP')), Audio()
        try:
            await Turn(session, model, audio).answer('okay', clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 1
            assert audio.spoken == ['What would you like to ask about the role?']
            assert session.plan.cross_used == 0
            assert session.memory.transcript[-1]['kind'] == 'closing'
        finally:
            await session.drain()
    asyncio.run(run())


def test_repeat_requested_by_candidate_is_allowed(tmp_path, monkeypatch):
    """New; closest duplicate guard: deliberate repeats must still reach audio.
    Protect the accessibility exception, with no new seam.
    """
    async def run():
        session = setup(tmp_path, monkeypatch)
        session.record('ai', spoken()['reply'], clock.utcnow(), clock.utcnow())
        model, audio = Replies(spoken()), Audio()
        try:
            await Turn(session, model, audio).answer('Please repeat that.', clock.utcnow(), clock.utcnow())
            assert len(model.calls) == 1 and audio.spoken == [spoken()['reply']]
        finally:
            await session.drain()
    asyncio.run(run())


def test_exhausted_fallback_does_not_repeat_an_opening_without_question_mark(tmp_path, monkeypatch):
    """New; closest duplicate-question case only covers question marks.
    Plans also use imperative prompts; replaying their opening must fail here.
    """
    async def run():
        session = setup(tmp_path, monkeypatch)
        topic = session.plan.current
        for text in [topic['openingQuestion'], *topic['probes']]:
            session.record('ai', text, clock.utcnow(), clock.utcnow())
        model, audio = Replies(OSError(503, 'unavailable'), OSError(503, 'unavailable')), Audio()
        try:
            await Turn(session, model, audio).answer('okay', clock.utcnow(), clock.utcnow())
            assert topic['openingQuestion'] not in audio.spoken[-1]
            assert topic['probes'][0] not in audio.spoken[-1]
        finally:
            await session.drain()
    asyncio.run(run())


def test_hung_reply_retries_once_within_four_seconds(tmp_path, monkeypatch):
    """New; closest retry case uses immediate failures, not a hanging provider.
    A per-attempt four-second timeout or old judge wait exceeds this turn budget.
    The real deadline is exercised; no timeout seam or fixed sleep is needed.
    """
    async def run():
        import time
        session = setup(tmp_path, monkeypatch)
        calls, cancelled = [], []
        class Hung:
            async def complete(self, role, *args, **kwargs):
                calls.append(role)
                try:
                    await asyncio.Event().wait()
                finally:
                    cancelled.append(role)
        audio = Audio()
        try:
            started = time.monotonic()
            await asyncio.wait_for(Turn(session, Hung(), audio).answer(
                'I tested the cache.', clock.utcnow(), clock.utcnow()), 4.5)
            assert time.monotonic() - started < 4.5
            assert calls == cancelled == ['talker', 'talker']
            assert audio.spoken == [session.plan.current['probes'][0]]
        finally:
            await session.drain()
    asyncio.run(run())
