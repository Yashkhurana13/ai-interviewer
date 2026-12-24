"""Listening-clip proof: when a clip may play and what it must never touch.
New; closest test_turn.py covers acknowledgement clips after a finished answer only.
Credible regressions: clips over short or finished answers, endpoint silence counted
as speech, and clips in bursts. The live transcript path owns the echo test.
"""
import asyncio

from interviewer.backchannel import Backchannel


class Time:
    def __init__(self):
        self.at = 100.0

    def __call__(self):
        return self.at


def listener(monkeypatch, draw=0.0, **env):
    monkeypatch.setenv('BACKCHANNEL_PAUSE_MS', '10')
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    time, played, playback = Time(), [], asyncio.Event()

    def play(clip):
        played.append(clip)
        playback.set()

    return Backchannel(play, now=time, draw=lambda: draw), time, played, playback


async def say(listening, time, playback, spoken, *, vad_delay=0):
    """The candidate speaks for `spoken` seconds, then stays quiet past the pause."""
    listening.speech_started(time.at)
    time.at += spoken
    speech_end = time.at
    time.at += vad_delay
    listening.speech_stopped(speech_end)
    await wait_for_pause(playback)


async def wait_for_pause(playback):
    try:
        await asyncio.wait_for(playback.wait(), .1)
    except TimeoutError:
        pass  # No clip during the configured 10 ms pause or the observation window.
    playback.clear()


def test_clip_needs_enough_speech_then_a_pause(monkeypatch):
    async def run():
        listening, time, played, playback = listener(monkeypatch)
        await say(listening, time, playback, .3, vad_delay=.55)
        assert played == []                       # under 0.7 s of speech
        listening.speech_started(time.at)
        time.at += .5
        assert played == []                       # still talking: no pause yet
        listening.speech_stopped(time.at)
        await wait_for_pause(playback)
        assert len(played) == 1 and played[0].suffix == '.wav'
    asyncio.run(run())


def test_cooldown_and_no_clip_twice_in_a_row(monkeypatch):
    async def run():
        listening, time, played, playback = listener(monkeypatch)
        await say(listening, time, playback, 1)
        assert len(played) == 1
        time.at += 1.2                            # past the clip and its echo tail
        await say(listening, time, playback, 1)
        assert len(played) == 1                   # 2.2 s since the last clip: inside the cooldown
        for _ in range(6):
            time.at += 3
            await say(listening, time, playback, 1)
        assert len(played) == 7
        assert all(a != b for a, b in zip(played, played[1:]))
    asyncio.run(run())


def test_no_clip_once_the_answer_is_over_or_when_switched_off(monkeypatch):
    async def run():
        listening, time, played, playback = listener(monkeypatch)
        listening.speech_started(time.at)
        time.at += 2
        listening.speech_stopped(time.at)
        listening.turn_ended()                    # the turn detector closed the answer
        await wait_for_pause(playback)
        assert played == []
        await say(listening, time, playback, .5)  # a new answer starts its 0.7 s again
        assert played == []
        for options in (dict(BACKCHANNEL_ENABLED='false'), dict(BACKCHANNEL_PROBABILITY='0.5')):
            listening, time, played, playback = listener(monkeypatch, draw=.6, **options)
            await say(listening, time, playback, 2)
            assert played == []
            monkeypatch.delenv(next(iter(options)))
    asyncio.run(run())
