"""The real interviewer worker for tests/interviews/interviewer-worker.ts, against a real LiveKit server.
Only speech and the models are stand-ins. For each call it takes, it prints one line with what the
interview session was given, once it waits in the room, and one when it first speaks. Run with `start`, as the real one is.
With CANDIDATE_ANSWERS, a list of sentences, each sound after a silence in the candidate's real
microphone audio is heard as the next one, and the talker finishes the first topic after its answer.
"""
import json
import os
import time
from types import SimpleNamespace

import numpy as np
from livekit import rtc
from livekit.agents import AgentSession, JobExecutorType, WorkerOptions, cli, stt
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS

from interviewer import entrypoint
from interviewer.providers.llm import Result
from interviewer.providers.mocks import Summariser
from test_turn import Model
from test_voice import PRICES, Listener, Voice

waiting = {}
answers = json.loads(os.getenv('CANDIDATE_ANSWERS', '[]'))


class Answers(Listener):
    def stream(self, *, language=None, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        return Answer(stt=self, conn_options=conn_options)


class Answer(stt.RecognizeStream):
    async def _run(self):
        kinds, quiet, loud, ready = stt.SpeechEventType, 0, 0, True
        async for frame in self._input_ch:
            if not isinstance(frame, rtc.AudioFrame):
                continue
            if np.max(np.abs(np.asarray(frame.data).astype(float))) < 500:
                quiet, loud = quiet + frame.duration, 0
                ready = ready or quiet > .3
                continue
            quiet, loud = 0, loud + frame.duration
            if ready and loud > .2 and answers:
                ready = False
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.START_OF_SPEECH, speech_start_time=time.time() - loud))
                self._event_ch.send_nowait(stt.SpeechEvent(
                    type=kinds.FINAL_TRANSCRIPT, alternatives=[stt.SpeechData(language='en', text=answers.pop(0))]))
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.END_OF_SPEECH, speech_end_time=time.time()))


class Talker(Model):
    # The approved structured response replaces the removed function-call fixture.
    async def complete(self, role, messages, *, max_tokens):
        data = json.loads(messages[-1]['content'])
        reply = dict(step='MOVE_ON', reply='Thank you. ' + data['nextTopicQuestion']) if data['nextTopicQuestion'] else dict(
            step='CONTINUE', reply='That is clear.')
        return Result(text=json.dumps(reply), provider='mock', input_tokens=10, output_tokens=5, usd=0)


class Speech(AgentSession):
    def __init__(self, **providers):
        super().__init__(stt=providers['stt'], tts=providers['tts'], vad=None, turn_handling=dict(turn_detection='stt'))
        waiting['voice'] = self


class Interview(entrypoint.Session):
    def __init__(self, data, *rest):
        super().__init__(data, *rest)
        waiting['interview'], waiting['data'] = self, data


async def take_call(ctx):
    await entrypoint.entrypoint(ctx)
    voice, interview, data = waiting['voice'], waiting['interview'], waiting['data']

    @voice.on('conversation_item_added')
    def spoke(event):
        print('SPOKE ' + json.dumps(dict(to=sorted(ctx.room.remote_participants), text=event.item.text_content,
                                         listening=voice.input.audio_enabled)), flush=True)

    print('WAITING ' + json.dumps(dict(
        room=ctx.room.name, sessionId=data['sessionId'], firstName=data['candidate']['firstName'],
        topics=[topic['openingQuestion'] for topic in data['plan']['topics']], endAt=interview.clock.end_at.isoformat(),
        listening=voice.input.audio_enabled, said=len(interview.memory.transcript))), flush=True)


if __name__ == '__main__':
    entrypoint.AgentSession, entrypoint.Session = Speech, Interview
    entrypoint.profile.build = lambda _: SimpleNamespace(
        stt=Answers() if answers else Listener(), tts=Voice(), llm=Talker() if answers else Model(), config=PRICES, summariser=Summariser())
    # Threads, so the stand-ins above also hold inside each call.
    cli.run_app(WorkerOptions(entrypoint_fnc=take_call, prewarm_fnc=lambda proc: proc.userdata.update(vad=None),
                              load_fnc=lambda: 0.0, num_idle_processes=1, port=0, agent_name='interviewer',
                              job_executor_type=JobExecutorType.THREAD))
