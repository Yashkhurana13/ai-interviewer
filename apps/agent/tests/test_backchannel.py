"""Listening-clip proof: when a clip may play and what it must never touch.
New; closest test_turn.py covers acknowledgement clips after a finished answer only.
Credible regressions: clips over short or finished answers, clips in bursts, a clip's
echo counted as the candidate speaking, and clip text reaching the transcript.
Time is a controlled clock; the pause timer and the wiring are the production ones.
"""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from interviewer import clock
from interviewer.backchannel import Backchannel, seconds
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch


class Time:
    def __init__(self):
        self.at = 100.0

    def __call__(self):
        return self.at


def listener(monkeypatch, draw=0.0, **env):
    monkeypatch.setenv('BACKCHANNEL_PAUSE_MS', '10')
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    time, played = Time(), []
    return Backchannel(played.append, now=time, draw=lambda: draw), time, played


async def say(listening, time, spoken, wait=.05):
    """The candidate speaks for `spoken` seconds, then stays quiet past the pause."""
    listening.speech_started()
    time.at += spoken
    listening.speech_stopped()
    await asyncio.sleep(wait)


def test_clip_needs_enough_speech_then_a_pause(monkeypatch):
    async def run():
        listening, time, played = listener(monkeypatch)
        await say(listening, time, .5)
        assert played == []                       # under 0.7 s of speech
        listening.speech_started()
        time.at += .3
        await asyncio.sleep(.05)
        assert played == []                       # still talking: no pause yet
        listening.speech_stopped()
        await asyncio.sleep(.05)
        assert len(played) == 1 and played[0].suffix == '.wav'
    asyncio.run(run())


def test_cooldown_and_no_clip_twice_in_a_row(monkeypatch):
    async def run():
        listening, time, played = listener(monkeypatch)
        await say(listening, time, 1)
        assert len(played) == 1
        time.at += 1.2                            # past the clip and its echo tail
        await say(listening, time, 1)
        assert len(played) == 1                   # 2.2 s since the last clip: inside the cooldown
        for _ in range(6):
            time.at += 3
            await say(listening, time, 1)
        assert len(played) == 7
        assert all(a != b for a, b in zip(played, played[1:]))
    asyncio.run(run())


def test_no_clip_once_the_answer_is_over_or_when_switched_off(monkeypatch):
    async def run():
        listening, time, played = listener(monkeypatch)
        listening.speech_started()
        time.at += 2
        listening.speech_stopped()
        listening.turn_ended()                    # the turn detector closed the answer
        await asyncio.sleep(.05)
        assert played == []
        await say(listening, time, .5)            # a new answer starts its 0.7 s again
        assert played == []
        for options in (dict(BACKCHANNEL_ENABLED='false'), dict(BACKCHANNEL_PROBABILITY='0.5')):
            listening, time, played = listener(monkeypatch, draw=.6, **options)
            await say(listening, time, 2)
            assert played == []
            monkeypatch.delenv(next(iter(options)))
    asyncio.run(run())


def test_voice_activity_during_a_clip_is_ignored_and_clips_stay_out_of_the_transcript(tmp_path, monkeypatch):
    async def run():
        from interviewer import entrypoint
        monkeypatch.setenv('BACKCHANNEL_PAUSE_MS', '10')
        monkeypatch.setenv('BACKCHANNEL_PROBABILITY', '1')
        monkeypatch.setattr(entrypoint, 'ENDPOINT_SECONDS', -.1)
        monkeypatch.setattr(clock, 'utcnow', lambda: datetime(2026, 12, 19, 12, tzinfo=timezone.utc))
        handlers, played = {}, []
        voice = SimpleNamespace(on=lambda name, handler: handlers.__setitem__(name, handler))
        interview = Session(dispatch(), tmp_path, Summariser())
        agent = entrypoint.wire(voice, interview, None, played.append, {})
        time = agent.listening.now = Time()
        before = interview.context()
        state = lambda new, old: handlers['user_state_changed'](SimpleNamespace(new_state=new, old_state=old))

        state('speaking', 'listening')
        assert agent.began is not None            # the answer's start time is kept
        time.at += 1
        state('listening', 'speaking')
        await asyncio.sleep(.05)
        assert len(played) == 1 and agent.listening.deaf()

        agent.began = None
        state('speaking', 'listening')            # the clip's echo reaches the microphone
        state('listening', 'speaking')
        await asyncio.sleep(.05)
        assert agent.began is None and agent.listening.since is None and len(played) == 1

        time.at += seconds(played[0]) + .29       # still inside ECHO_TAIL_MS
        assert agent.listening.deaf()
        time.at += .02
        state('speaking', 'listening')
        assert agent.began is not None and not agent.listening.deaf()

        assert interview.memory.transcript == [] and interview.events == []
        assert interview.context() == before      # nothing for the live models to read
        await interview.drain()
    asyncio.run(run())
