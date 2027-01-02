"""Fix introduction-first.
Audit: call order, unscored introduction, clock cap and recovery are observable
through Interviewer with real LiveKit playback. A technical opening, lost checkpoint
or model-selected second follow-up breaks these assertions. Closest test_voice.py
never asks for an introduction. New boundary cases, no production-only test seam.
"""
import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest
from livekit.agents import AgentSession

from interviewer import clock, entrypoint
from interviewer.providers.llm import Result
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_voice import Listener, Voice, Speaker, PRICES


class Talker:
    def __init__(self, transition=False):
        self.calls, self.transition = [], transition

    async def complete(self, role, messages, **kwargs):
        data = json.loads(messages[-1]['content'])
        self.calls.append(data)
        # Deliberately requests a follow-up even on the second answer or after time.
        # Code, not this third-party response, must enforce the phase limit.
        reply = {'step': 'FOLLOW_UP', 'reply': 'Which project would you like to describe?'}
        if self.transition and len(self.calls) > 1:
            reply = {'step': 'CONTINUE', 'reply': 'You mentioned invoice queues. ' + data['introductionQuestion']}
        return Result(json.dumps(reply),
                      'mock', 10, 10, 0)


@pytest.mark.parametrize('answer,elapsed,restore', [
    ('I build services at KnackLabs and work with Python.', 5, False),
    ('skip', 5, False), ('Hi', 5, False),
    ('I build services at KnackLabs and work with Python.', 121, 'restart'),
    ('I build services at KnackLabs and work with Python.', 5, 'rejoin'),
    ('I build services at KnackLabs and work with Python.', 5, 'followup_restart'),
])
def test_introduction_precedes_topics_and_remains_unscored(tmp_path, monkeypatch, answer, elapsed, restore):
    async def run():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        data = dispatch()
        data['rubric']['sectionMinutes'] = {'intro': 2}
        model = Talker(transition=restore == 'rejoin')
        session = Session(data, tmp_path, Summariser())
        voice = AgentSession(stt=Listener(), tts=Voice(), vad=None,
                             turn_handling=dict(turn_detection='manual'))
        voice.output.audio = Speaker()
        agent = entrypoint.wire(voice, session, model, PRICES)
        try:
            await voice.start(agent)
            session.begin()
            await agent.open()
            opening = session.memory.transcript[0]
            assert 'AI interviewer' in opening['text'] and 'Engineer' in opening['text']
            assert 'introduce' in opening['text'].lower()
            assert data['plan']['topics'][0]['openingQuestion'] not in opening['text']
            assert opening['topicId'] is None
            async def recover():
                nonlocal session, voice, agent
                session.disconnect()
                await session.drain()
                if restore in ('restart', 'followup_restart'):
                    for task in list(agent.tasks):
                        task.cancel()
                    await asyncio.gather(*agent.tasks, return_exceptions=True)
                    await voice.aclose()
                    session = Session(data, tmp_path, Summariser())
                    voice = AgentSession(stt=Listener(), tts=Voice(), vad=None,
                                         turn_handling=dict(turn_detection='manual'))
                    voice.output.audio = Speaker()
                    agent = entrypoint.wire(voice, session, model, PRICES)
                    await voice.start(agent)
                session.rejoin()
                await agent.open('Welcome back.')
                assert sum('Hello Test' in line['text'] for line in session.memory.transcript) == 1
                assert all(line['topicId'] is None for line in session.memory.transcript)
            if restore and restore != 'followup_restart':
                await recover()
            now += timedelta(seconds=elapsed)
            await agent.turn.answer(answer, now, now)
            if elapsed < 120 and len(answer.split()) > 1:
                assert session.memory.transcript[-1]['topicId'] is None
                if restore == 'followup_restart':
                    await recover()
                    assert session.intro['followups'] == 1
                await agent.turn.answer('My project is a queue for invoices.', now, now)
            lines = session.memory.transcript
            candidates = [line for line in lines if line['speaker'] == 'candidate']
            assert candidates and all(line['topicId'] is None for line in candidates)
            assert lines[-1]['topicId'] == 't1'
            assert data['plan']['topics'][0]['openingQuestion'] in lines[-1]['text']
            assert len([line for line in lines if line['speaker'] == 'ai' and line['topicId'] is None]) <= (3 if restore else 2)
            if restore == 'rejoin':
                assert lines[-1]['text'].startswith('You mentioned invoice queues.')
            assert not session.plan.results and session.plan.cross_used == 0
            assert answer in session.context()
            assert session.plan.started_at == now.isoformat()
        finally:
            for task in list(agent.tasks):
                task.cancel()
            await asyncio.gather(*agent.tasks, return_exceptions=True)
            await voice.aclose()
            await session.cancel()
    asyncio.run(run())


def test_introduction_deadline_starts_the_topic_without_another_model_request(tmp_path):
    """New; closest the order case above: silence after a follow-up needs a timer,
    not another candidate turn. Real deadline and playback; no fixed test sleep.
    A late final transcript must remain introduction context, never topic evidence.
    """
    async def run():
        data = dispatch()
        data['startAt'] = clock.utcnow().isoformat()
        data['endAt'] = (clock.utcnow() + timedelta(minutes=15)).isoformat()
        data['rubric']['sectionMinutes'] = {'intro': .25}
        session = Session(data, tmp_path, Summariser())
        model = Talker()
        voice = AgentSession(stt=Listener(), tts=Voice(), vad=None,
                             turn_handling=dict(turn_detection='manual'))
        voice.output.audio = Speaker()
        agent = entrypoint.wire(voice, session, model, PRICES)
        try:
            await voice.start(agent)
            session.begin()
            await agent.open()
            assert 'introduce' in session.memory.transcript[0]['text']
            start = clock.utcnow()
            await agent.turn.answer('I build invoice queues at KnackLabs.', start, start)
            assert session.memory.transcript[-1]['topicId'] is None
            await asyncio.wait_for(asyncio.gather(*agent.tasks), 17)
            assert session.memory.transcript[-1]['topicId'] == 't1'
            assert data['plan']['topics'][0]['openingQuestion'] in session.memory.transcript[-1]['text']
            assert len(model.calls) == 1
            await agent.turn.answer('I meant the queue project.', start, clock.utcnow())
            assert session.memory.transcript[-1]['topicId'] is None
            assert len(model.calls) == 1
        finally:
            for task in list(agent.tasks):
                task.cancel()
            await asyncio.gather(*agent.tasks, return_exceptions=True)
            await voice.aclose()
            await session.cancel()
    asyncio.run(run())
