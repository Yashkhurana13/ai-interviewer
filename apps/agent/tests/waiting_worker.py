"""The real interviewer worker for tests/scheduling/timeline.test.ts, against a real LiveKit server.
Only speech and the models are stand-ins. For each call it takes, it prints one line with what the
interview session was given, once it waits in the room, and one when it first speaks. Run with `start`, as the real one is.
"""
import json
from types import SimpleNamespace

from livekit.agents import AgentSession, JobExecutorType, WorkerOptions, cli

from interviewer import entrypoint
from interviewer.providers.mocks import Summariser
from test_turn import Model
from test_voice import PRICES, Listener, Voice

waiting = {}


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
        stt=Listener(), tts=Voice(), llm=Model(), config=PRICES, summariser=Summariser())
    # Threads, so the stand-ins above also hold inside each call.
    cli.run_app(WorkerOptions(entrypoint_fnc=take_call, prewarm_fnc=lambda proc: proc.userdata.update(vad=None),
                              load_fnc=lambda: 0.0, num_idle_processes=1, port=0, agent_name='interviewer',
                              job_executor_type=JobExecutorType.THREAD))
