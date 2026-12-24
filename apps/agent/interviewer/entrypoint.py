"""LiveKit worker: one explicit dispatch becomes one spoken interview (LLD 6.1)."""
import asyncio
import json
import logging
import os

from livekit import rtc
from livekit.agents import (Agent, AgentSession, BackgroundAudioPlayer, JobContext, JobProcess,
                            WorkerOptions, cli, inference)
from livekit.agents.voice import io, room_io
from livekit.agents.voice.background_audio import AudioConfig
from livekit.plugins import silero

from interviewer import clock
from interviewer.backchannel import Backchannel
from interviewer.providers import profile
from interviewer.session import Session
from interviewer.turn import Heard, Turn

ENDPOINT_SECONDS = .5
log = logging.getLogger(__name__)


class RoomAudio:
    """The turn path's audio edge: replies through the voice, clips on their own track."""

    def __init__(self, voice, play):
        self.voice, self.play = voice, play

    async def play_clip(self, path):
        self.play(path)  # starts at once and never delays the reply

    async def speak(self, text):
        start = clock.utcnow()
        handle = await self.voice.say(text)
        heard = text
        if handle.interrupted:
            # LiveKit keeps only what was played before the candidate cut in.
            said = next((item.text_content for item in reversed(handle.chat_items)
                         if item.type == 'message'), None) or ''
            heard = os.path.commonprefix([text, said])
        return Heard(heard, start, clock.utcnow(), handle.interrupted)


class GuardedMicrophone(io.AudioInput):
    def __init__(self, source, listening):
        super().__init__(label='echo-guarded microphone', source=source)
        self.listening = listening

    async def __anext__(self):
        frame = await super().__anext__()
        if self.listening.deaf():
            # Keep the audio clock running without sending the clip's echo to VAD or STT.
            return rtc.AudioFrame.create(frame.sample_rate, frame.num_channels, frame.samples_per_channel)
        return frame


class Interviewer(Agent):
    """No built-in model: each finished candidate turn goes to the coded turn path."""

    def __init__(self, turn, listening):
        super().__init__(instructions='Replies come from the interview controller.')
        self.turn, self.listening, self.began, self.tasks = turn, listening, None, set()

    def run(self, work):
        task = asyncio.create_task(work)
        self.tasks.add(task)
        task.add_done_callback(self._done)

    def _done(self, task):
        self.tasks.discard(task)
        if not task.cancelled() and task.exception():
            log.error('Interview turn failed', exc_info=task.exception())

    async def on_user_turn_completed(self, turn_ctx, new_message):
        end = clock.utcnow()
        start, self.began = self.began or end, None
        self.listening.turn_ended()
        text = (new_message.text_content or '').strip()
        if text:
            self.run(self.turn.answer(text, start, end))

    def guard_microphone(self, voice):
        if voice.input.audio is not None:
            voice.input.audio = GuardedMicrophone(voice.input.audio, self.listening)

    async def open(self):
        """The first question is the plan's own; a restored interview has asked it already."""
        session = self.turn.session
        if session.memory.transcript or not session.plan.current:
            return
        async with self.turn.lock:
            await self.turn._speak(
                f"Hello {session.dispatch['candidate']['firstName']}, I am the AI interviewer for the "
                f"{session.dispatch['role']['title']} role. {session.plan.current['openingQuestion']}",
                'question')


def wire(voice, interview, llm, play, prices):
    """Join the voice pipeline to the interview controller; returns the agent to start."""
    listening = Backchannel(play, settle=ENDPOINT_SECONDS + .1)
    agent = Interviewer(Turn(interview, llm, RoomAudio(voice, play)), listening)

    def user_state(event):
        if event.new_state == 'speaking':
            if not listening.deaf():
                agent.began = agent.began or clock.utcnow()
            listening.speech_started()
        elif event.old_state == 'speaking':
            listening.speech_stopped()

    # LiveKit reports running totals since this process joined; a restored interview adds to its own.
    earlier = {u['role']: dict(u) for u in interview.usage if u['role'] in ('stt', 'tts')}

    def usage(event):
        seconds = sum(u.audio_duration for u in event.usage.model_usage if u.type == 'stt_usage')
        characters = sum(u.characters_count for u in event.usage.model_usage if u.type == 'tts_usage')
        for role, units, usd in (('stt', seconds, seconds / 60 * prices['stt']['usd_per_minute']),
                                 ('tts', characters, characters / 1e6 * prices['tts']['usd_per_million_characters'])):
            if not units:
                continue
            total = next((u for u in interview.usage if u['role'] == role), None)
            if total is None:
                total = dict(role=role, provider=prices[role]['provider'])
                interview.usage.append(total)
            before = earlier.get(role, dict(units=0, usd=0))
            total['units'], total['usd'] = before['units'] + units, before['usd'] + usd

    voice.on('user_state_changed', user_state)
    voice.on('session_usage_updated', usage)
    return agent


async def entrypoint(ctx: JobContext):
    dispatch = json.loads(ctx.job.metadata)
    providers = profile.build(dispatch['profile'])
    interview = Session(dispatch, os.getenv('BACKUP_DIR', '/var/lib/interviewer/backup'), providers.summariser)
    providers.summariser.usage = interview.usage
    voice = AgentSession(
        stt=providers.stt, tts=providers.tts, vad=ctx.proc.userdata['vad'],
        turn_handling=dict(
            turn_detection=inference.TurnDetector(version='v1-mini'),
            endpointing=dict(min_delay=ENDPOINT_SECONDS),
            interruption=dict(min_words=int(os.getenv('MIN_INTERRUPTION_WORDS', '2')),
                              resume_false_interruption=True),
            preemptive_generation=dict(enabled=False)))
    player = BackgroundAudioPlayer()
    volume = float(os.getenv('BACKCHANNEL_VOLUME', '.6'))
    agent = wire(voice, interview, providers.llm,
                 lambda clip: player.play(AudioConfig(str(clip), volume=volume)), providers.config)
    await ctx.connect()
    # The candidate may drop and rejoin until the booked end, so a disconnect must not close the call.
    await voice.start(agent, room=ctx.room, record=False,
                      room_options=room_io.RoomOptions(close_on_disconnect=False))
    agent.guard_microphone(voice)
    await player.start(room=ctx.room, agent_session=voice)
    await agent.open()


def prewarm(proc: JobProcess):
    proc.userdata['vad'] = silero.VAD.load()


def load(server):
    """Booked capacity is the limit: the worker reports full at 1.0."""
    return min(len(server.active_jobs) / max(int(os.getenv('MAX_CONCURRENT_INTERVIEWS', '1')), 1), 1.0)


if __name__ == '__main__':
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint, prewarm_fnc=prewarm, load_fnc=load,
                              load_threshold=1.0, num_idle_processes=1, agent_name='interviewer'))
