"""LiveKit worker: one explicit dispatch becomes one spoken interview (LLD 6.1)."""
import asyncio
import json
import logging
import os
from datetime import datetime, timezone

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
RESTORED = 'Sorry about that, let us continue.'
log = logging.getLogger(__name__)


class RoomAudio:
    """The turn path's audio edge: replies through the voice, clips on their own track."""

    def __init__(self, voice, play, can_speak=None):
        self.voice, self.play = voice, play
        self.can_speak = can_speak or (lambda: True)

    async def play_clip(self, path):
        self.play(path)  # starts at once and never delays the reply

    async def speak(self, text):
        heard, started, stopped, interrupted = '', None, None, False
        # A completed sentence has a firm playout boundary. The SDK's partial transcript
        # is not reliable at a cut-off (notably when TTS reads a number), so keep only
        # sentence handles that finished before the interruption or synthesis failure.
        from livekit.agents.tokenize.blingfire import SentenceTokenizer

        sentences = SentenceTokenizer(min_sentence_len=1, retain_format=True).tokenize(text)
        for sentence in sentences or [text]:
            if not self.can_speak():
                break
            handle = await self.voice.say(sentence)
            interrupted = handle.interrupted
            message = next((item for item in reversed(handle.chat_items)
                            if item.type == 'message' and item.role == 'assistant'), None)
            if handle.exception() is not None or message is None or interrupted:
                break

            spoken = message.text_content or ''
            message_start = message.metrics.get('started_speaking_at')
            message_stop = message.metrics.get('stopped_speaking_at')
            if not sentence.startswith(spoken) or not message_start or not message_stop:
                break
            heard += spoken
            started = started or message_start
            stopped = message_stop

        if not heard or started is None or stopped is None:
            return Heard('', clock.utcnow(), clock.utcnow(), interrupted)
        return Heard(heard, datetime.fromtimestamp(started, timezone.utc),
                     datetime.fromtimestamp(stopped, timezone.utc), interrupted)


class GuardedMicrophone(io.AudioInput):
    def __init__(self, source, listening):
        super().__init__(label='echo-guarded microphone', source=source)
        self.listening = listening

    async def __anext__(self):
        return self.listening.filter_audio(await super().__anext__())


class Interviewer(Agent):
    """No built-in model: each finished candidate turn goes to the coded turn path."""

    def __init__(self, turn, listening):
        super().__init__(instructions='Replies come from the interview controller.')
        self.turn, self.listening, self.tasks = turn, listening, set()
        self.began = self.spoke_until = None
        self.ending = False
        self.finished = asyncio.Event()

    def run(self, work):
        task = asyncio.create_task(work)
        self.tasks.add(task)
        task.add_done_callback(self._done)
        return task

    def _done(self, task):
        self.tasks.discard(task)
        if not task.cancelled() and (error := task.exception()):
            log.error('Interview turn failed', extra={'errorType': type(error).__name__})
        if self.turn.session.end_status:
            self.finished.set()

    def answer_bounds(self):
        end = min(self.spoke_until or clock.utcnow(), self.turn.session.clock.end_at)
        start = min(self.began or end, end)
        self.began = self.spoke_until = None
        self.listening.turn_ended()
        return start, end

    async def on_user_turn_completed(self, turn_ctx, new_message):
        start, end = self.answer_bounds()
        text = (new_message.text_content or '').strip()
        session = self.turn.session
        if text and not self.ending and not session.paused:
            self.run(self.turn.answer(text, start, end))
        elif text and session.recording_allowed:
            session.record('candidate', text, start, end)

    def guard_microphone(self, voice):
        if voice.input.audio is not None:
            voice.input.audio = GuardedMicrophone(voice.input.audio, self.listening)

    def last_question(self):
        asked = [line['text'] for line in self.turn.session.memory.transcript
                 if line['speaker'] == 'ai' and line['kind'] in ('question', 'cross', 'closing')]
        # Asking again leaves out the greeting that came with the first question.
        return asked[-1].removeprefix(self.greeting()).strip() if asked else ''

    def greeting(self):
        dispatch = self.turn.session.dispatch
        return f"Hello {dispatch['candidate']['firstName']}, I am the AI interviewer for the {dispatch['role']['title']} role."

    async def say(self, text, kind):
        """A line the code owns: a return greeting, a repeat or a pause. Heard words only are kept."""
        async with self.turn.lock:
            if self.ending or self.turn.session.gate() in ('paused', 'ended'):
                return
            await self.turn._speak(text, kind)

    async def repeat(self):
        """Says the latest question again. It waits for a turn in progress, so a question the
        interviewer is still asking is the one repeated, not the one before it."""
        async with self.turn.lock:
            question = self.last_question()
            if question and not self.ending and self.turn.session.gate() not in ('paused', 'ended'):
                await self.turn._speak(question, 'followup')

    def control(self, packet):
        """The room's Repeat and A moment buttons. Anything else on the topic is ignored."""
        if packet.topic != 'interview.control' or packet.participant is None:
            return
        try:
            kind = json.loads(packet.data)['type']
        except (ValueError, TypeError, KeyError):
            return
        if kind == 'repeat':
            self.run(self.repeat())
        elif kind == 'moment':
            self.run(self.say('Of course. Take your time.', 'filler'))

    async def open(self, returning=''):
        """The first question is the plan's own; a restored interview has asked it already."""
        session = self.turn.session
        if session.memory.transcript:
            if returning:
                await self.say(f'{returning} {self.last_question()}'.strip(), 'followup')
            return
        async with self.turn.lock:
            if not session.plan.current or session.gate() in ('paused', 'ended'):
                return
            await self.turn._speak(f"{self.greeting()} {session.plan.current['openingQuestion']}", 'question')


def wire(voice, interview, llm, play, prices):
    """Join the voice pipeline to the interview controller; returns the agent to start."""
    listening = Backchannel(play, settle=ENDPOINT_SECONDS + .1)

    def can_speak():
        return interview.recording_allowed and not interview.paused and interview.clock.remaining() > 0

    agent = Interviewer(Turn(interview, llm, RoomAudio(voice, play, can_speak)), listening)

    def user_state(event):
        boundary = event.speech_timestamp
        when = datetime.fromtimestamp(boundary if boundary is not None else event.created_at, timezone.utc)
        if event.new_state == 'speaking':
            agent.began = agent.began or when
            agent.spoke_until = None
            if not agent.ending and not interview.paused:
                listening.speech_started(when.timestamp())
        elif event.old_state == 'speaking':
            agent.spoke_until = when
            if not agent.ending and not interview.paused:
                listening.speech_stopped(when.timestamp())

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
    voice.input.set_audio_enabled(False)
    await player.start(room=ctx.room, agent_session=voice)
    room = ctx.room
    # A backup with words in it means this process took over an interview that was already running.
    restored = bool(interview.memory.transcript)
    identity = None
    active = False
    pending_drop = None

    async def keep_pending_answer():
        if agent.began is None or not interview.recording_allowed:
            return
        text = (await voice.commit_user_turn(skip_reply=True)).strip()
        start, end = agent.answer_bounds()
        if text and interview.recording_allowed:
            interview.record('candidate', text, start, end)

    async def resume(dropped):
        nonlocal restored
        if dropped is not None:
            await asyncio.gather(dropped, return_exceptions=True)
        if not active or agent.ending or not interview.clock.remaining():
            return
        returning = RESTORED if restored else ''
        if interview.paused:
            interview.rejoin()
            returning = returning or 'Welcome back.'
        restored = False
        interview.begin()
        voice.input.set_audio_enabled(True)
        await agent.open(returning)

    @room.on('participant_connected')
    def joined(participant):
        nonlocal identity, active
        if (agent.ending or interview.end_status or not interview.clock.remaining()
                or not participant.identity.startswith('cand-')
                or active or (identity is not None and identity != participant.identity)):
            return
        identity, active = participant.identity, True
        voice.room_io.set_participant(identity)
        agent.run(resume(pending_drop))

    @room.on('participant_disconnected')
    def left(participant):
        nonlocal active, pending_drop
        if participant.identity != identity or not active or agent.ending or interview.end_status:
            return
        active = False
        interview.disconnect()
        voice.input.set_audio_enabled(False)
        agent.listening.turn_ended()
        voice.interrupt(force=True)
        pending_drop = agent.run(keep_pending_answer())

    @room.on('disconnected')
    def closed(reason):
        # The web app deletes the room when the candidate presses Stop. Any other loss of the
        # room keeps the backup, so a new process can carry on.
        if reason == rtc.DisconnectReason.ROOM_DELETED and not interview.end_status and not agent.ending:
            interview.end_interview('candidate_ended')
            agent.finished.set()

    room.on('data_received', agent.control)
    for participant in room.remote_participants.values():
        joined(participant)

    async def booked_end():
        while not interview.end_status and (remaining := interview.clock.remaining()):
            try:
                await asyncio.wait_for(agent.finished.wait(), remaining)
            except TimeoutError:
                pass
        agent.ending = True
        agent.listening.turn_ended()
        # Stop at the booked end, let the SDK flush the last answer and only then freeze evidence.
        voice.input.set_audio_enabled(False)
        try:
            await voice.interrupt(force=True)
            if not interview.paused:
                await keep_pending_answer()
        except Exception as error:
            log.error('Could not flush interview speech', extra={'errorType': type(error).__name__})
        try:
            if agent.tasks:
                await asyncio.gather(*agent.tasks, return_exceptions=True)
            if identity is not None:
                interview.gate()
                if not await interview.push_end():
                    log.error('Interview transcript push was not accepted', extra={'sessionId': dispatch['sessionId']})
            elif not interview.memory.transcript:
                # Nobody came: there is nothing to report and nothing to keep on this disk.
                await interview.room_deleted()
        finally:
            ctx.shutdown('interview ended')

    end_task = asyncio.create_task(booked_end())

    async def shutdown():
        # An early job loss keeps the checkpoint available for recovery.
        if not end_task.done() and not interview.end_status and interview.clock.remaining():
            end_task.cancel()
        result, = await asyncio.gather(end_task, return_exceptions=True)
        if isinstance(result, Exception):
            log.error('Interview finalization failed', extra={'errorType': type(result).__name__})
        agent.ending = True
        agent.listening.turn_ended()
        for task in agent.tasks:
            task.cancel()
        await asyncio.gather(*agent.tasks, return_exceptions=True)
        await voice.aclose()
        await player.aclose()
        await interview.drain()

    ctx.add_shutdown_callback(shutdown)


def prewarm(proc: JobProcess):
    proc.userdata['vad'] = silero.VAD.load()


def load(server):
    """Booked capacity is the limit: the worker reports full at 1.0."""
    return min(len(server.active_jobs) / max(int(os.getenv('MAX_CONCURRENT_INTERVIEWS', '1')), 1), 1.0)


if __name__ == '__main__':
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint, prewarm_fnc=prewarm, load_fnc=load,
                              load_threshold=1.0, num_idle_processes=1, agent_name='interviewer'))
