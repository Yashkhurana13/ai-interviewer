"""Fix introduction-first.
Audit: call order, unscored introduction, clock cap and recovery are observable
through Interviewer with real LiveKit playback. A technical opening, lost checkpoint
or model-selected second follow-up breaks these assertions. Closest test_voice.py
never asks for an introduction. New boundary cases, no production-only test seam.
"""
import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest
from livekit.agents import AgentSession

from interviewer import clock, entrypoint
from interviewer.providers.llm import Result
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_conversation_steps import Replies, spoken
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


@asynccontextmanager
async def opened_interview(session, model):
    voice = AgentSession(stt=Listener(), tts=Voice(), vad=None,
                         turn_handling=dict(turn_detection='manual'))
    voice.output.audio = Speaker()
    agent = entrypoint.wire(voice, session, model, PRICES)
    try:
        await voice.start(agent)
        session.begin()
        await agent.open()
        yield agent
    finally:
        for task in list(agent.tasks):
            task.cancel()
        await asyncio.gather(*agent.tasks, return_exceptions=True)
        await voice.aclose()
        await session.cancel()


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


@pytest.mark.parametrize('step', ['CONTINUE', 'EASIER', 'MOVE_ON'])
def test_introduction_skip_question_starts_the_planned_topic(tmp_path, monkeypatch, step):
    """New; closest order case: a question-shaped skip must follow the model
    step, not remain an unscored introduction. The old '?' branch loses the
    topic boundary. Real entry/playback, no production seam.
    """
    async def run():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        data = dispatch()
        session = Session(data, tmp_path, Summariser())
        model = Replies(spoken(step, 'We can start. What did you build?'))
        async with opened_interview(session, model) as agent:
            await agent.turn.answer('Can we skip this and start?', now, now)
            assert session.memory.transcript[-1]['topicId'] == 't1'
            assert session.memory.transcript[-1]['text'] == 'We can start. ' + data['plan']['topics'][0]['openingQuestion']
            assert len(model.calls) == 1 and not session.introducing
    asyncio.run(run())


def test_candidate_questions_preserve_the_one_introduction_followup(tmp_path, monkeypatch):
    """New; closest order case never asks a role question. FOLLOW_UP answers
    a candidate question without spending their one introduction follow-up;
    CONTINUE afterwards must start the scored topic. No new seam.
    """
    async def run():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        data = dispatch()
        session = Session(data, tmp_path, Summariser())
        replies = [spoken('FOLLOW_UP', 'I do not have that information. Please ask the recruiter. Can you introduce yourself?'),
                   spoken('FOLLOW_UP', 'You built a queue. How did your queue handle failed jobs?'),
                   spoken('FOLLOW_UP', 'This call lasts fifteen minutes. How did your queue handle failed jobs?'),
                   spoken('CONTINUE', 'We can start with your queue.')]
        model = Replies(*replies)
        async with opened_interview(session, model) as agent:
            for answer in ('What is the team culture?', 'I built a queue for invoice emails.', 'How long is this call?'):
                await agent.turn.answer(answer, now, now)
                assert session.introducing and session.memory.transcript[-1]['topicId'] is None
            assert session.intro['followups'] == 1
            assert [line['text'] for line in session.memory.transcript if line['speaker'] == 'ai'][1:] == [r['reply'] for r in replies[:3]]
            assert model.calls[-1][1]['interviewMinutes'] == 15
            await agent.turn.answer('Can we start the technical questions now?', now, now)
            assert session.memory.transcript[-1]['text'].startswith('We can start with your queue.')
            assert session.memory.transcript[-1]['topicId'] == 't1'
            assert len(model.calls) == 4
    asyncio.run(run())


def test_dotted_names_remain_whole_in_topic_links_and_question_checks(tmp_path, monkeypatch):
    """New; closest transition/order case has no dotted product name. Splitting
    Node.js truncates the transition and hides long questions from validation.
    At the playback boundary, no fragment or refused reply can be heard. No seam.
    """
    async def run():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        data = dispatch()
        opening = 'How do you manage asynchronous operations in Node.js?'
        data['plan']['topics'][0]['openingQuestion'] = opening
        long = 'How did you personally design and implement every part of your application to handle asynchronous operations across all services in Node.js?'
        model = Replies(spoken('CONTINUE', 'We can start. ' + opening),
                        spoken(reply=long), spoken(reply=long))
        session = Session(data, tmp_path, Summariser())
        async with opened_interview(session, model) as agent:
            await agent.turn.answer('skip', now, now)
            assert session.memory.transcript[-1]['text'] == 'We can start. ' + opening
            await agent.turn.answer('I built a job queue.', now, now)
            assert session.memory.transcript[-1]['text'] == data['plan']['topics'][0]['probes'][0]
            assert len(model.calls) == 3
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
