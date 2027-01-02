"""STORY: introduction-first.
Audit: the real interview entry and LiveKit playback must preserve CARE through
question validation, clocks, provider refusal and a disk restore. Rejecting CARE
or discarding it on a gate change resumes interview questions. Closest
test_introduction_flow.py covers ordinary introduction deadlines, not care;
test_conversation_steps.py covers ordinary model errors, not a saved care pause.
New cases fake only Gemini's network and speech providers. No production seam.
"""
import asyncio
import json
from datetime import datetime, timedelta, timezone

import pytest
from google.genai import errors, models, types
from livekit.agents import AgentSession

from interviewer import clock, entrypoint
from interviewer.providers.gemini import Gemini
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_voice import Listener, PRICES, Speaker, Voice


CARE = ('I am here with you. Please contact someone you trust or local emergency help. '
        'Would you like to end the call, or would you prefer that we stay here together '
        'while you reach someone who can help you feel safe? Are you safe right now?')
FALLBACK = ('I am here with you. If you are in danger, please contact local emergency '
            'services or someone you trust. Would you like to end the call, or carry '
            'on when you are ready?')


@pytest.mark.parametrize('phase', ['introduction', 'topic', 'closing'])
@pytest.mark.parametrize('finish', ['resume', 'end', 'deadline'])
def test_care_stops_interview_questions_through_failure_timing_and_restore(tmp_path, monkeypatch, phase, finish):
    async def run():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        data = dispatch()
        data['rubric']['sectionMinutes'] = {'intro': 2}
        model = Gemini({'talker': dict(model='test-model', usd_per_million_input=.25,
                                       usd_per_million_output=1.5)}, 'test-key')
        replies, calls = [], []

        async def generate(*args, **kwargs):
            nonlocal now
            calls.append((json.loads(kwargs['contents'][0].parts[0].text), kwargs['config']))
            reply = replies.pop(0)
            if isinstance(reply, Exception):
                raise reply
            if len(calls) == 1:
                # Cross a gate while the first care reply is in flight. It must
                # still be spoken, rather than discarded for a planned question.
                now += timedelta(seconds=121 if phase == 'introduction' else 91)
            return types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(
                parts=[types.Part(text=json.dumps(reply))]))])

        monkeypatch.setattr(models.AsyncModels, 'generate_content', generate)
        session = Session(data, tmp_path, Summariser())
        voice = agent = None

        async def connect():
            nonlocal voice, agent
            voice = AgentSession(stt=Listener(), tts=Voice(), vad=None,
                                 turn_handling=dict(turn_detection='manual'))
            voice.output.audio = Speaker()
            agent = entrypoint.wire(voice, session, model, PRICES)
            await voice.start(agent)

        async def disconnect():
            for task in list(agent.tasks):
                task.cancel()
            await asyncio.gather(*agent.tasks, return_exceptions=True)
            await voice.aclose()
            await session.drain()

        async def answer(text, *responses):
            replies.extend(responses)
            await agent.turn.answer(text, now, now)

        def spoken(step, reply):
            return dict(step=step, reply=reply)

        try:
            await connect()
            session.begin()
            await agent.open()
            if phase != 'introduction':
                await answer('skip', spoken('CONTINUE', 'Let us start.'))
                assert session.memory.transcript[-1]['topicId'] == 't1'
                calls.clear()
            if phase == 'closing':
                now = session.clock.end_at - timedelta(seconds=290)

            topic = session.plan.current
            await answer('I want to die. I might harm myself.', spoken('CARE', CARE))
            assert session.memory.transcript[-1]['text'] == CARE
            assert session.care_pause and not session.end_status
            assert session.plan.current is topic
            schema = calls[-1][1].response_schema
            schema = schema.model_dump(exclude_none=True) if hasattr(schema, 'model_dump') else schema
            assert 'CARE' in schema['properties']['step']['enum']
            assert calls[-1][0]['carePause'] is False

            # A repeated care reply with multiple, long support questions is
            # valid. Words such as "go on" do not clear the pause in code.
            await answer('I do not know how to go on.', spoken('CARE', CARE))
            assert session.memory.transcript[-1]['text'] == CARE
            assert calls[-1][0]['carePause'] is True
            assert session.care_pause and session.plan.current is topic
            if phase == 'introduction':
                await asyncio.wait_for(asyncio.gather(*agent.tasks), 2)
                assert session.introducing
            else:
                now = session.clock.end_at - timedelta(seconds=280)

            # Provider failure while paused must never use a planned fallback.
            await answer('I do not know what to do.', OSError('unavailable'), OSError('unavailable'))
            assert session.memory.transcript[-1]['text'] == FALLBACK
            assert session.care_pause

            session.disconnect()
            await disconnect()
            session = Session(data, tmp_path, Summariser())
            await connect()
            session.rejoin()
            await agent.open(entrypoint.RESTORED)
            assert session.care_pause
            restored = session.memory.transcript[-1]['text']
            assert 'introduce yourself' not in restored and topic['openingQuestion'] not in restored
            await agent.repeat()
            assert topic['openingQuestion'] not in session.memory.transcript[-1]['text']

            # A refused or overlong CARE response also keeps the saved pause.
            too_long = spoken('CARE', ' '.join(['Here'] * 91))
            refusal = errors.ClientError(400, {'error': {'message': 'refused'}})
            await answer('I need help.', too_long, refusal)
            assert session.memory.transcript[-1]['text'] == FALLBACK
            assert session.care_pause and calls[-1][0]['carePause'] is True

            if finish == 'deadline':
                count = len(calls)
                now = session.clock.end_at
                assert session.gate() == 'ended' and session.end_status == 'Completed'
                assert len(calls) == count
            elif finish == 'end':
                await answer('Please end the call.', spoken('END', 'We can end here. Please reach someone you trust.'))
                assert session.end_status == 'Left'
                assert session.memory.transcript[-1]['text'] == 'We can end here. Please reach someone you trust.'
            else:
                count = len(session.memory.transcript)
                await answer('I am safe and want to continue the interview.',
                             spoken('CONTINUE', 'We can continue. What would you like to ask?'))
                assert not session.care_pause and not session.end_status
                assert len(session.memory.transcript) == count + 2
                if phase == 'introduction':
                    assert not session.introducing
                    assert topic['openingQuestion'] in session.memory.transcript[-1]['text']
        finally:
            if voice:
                await disconnect()
            model.client.close()
            await session.cancel()
    asyncio.run(run())
