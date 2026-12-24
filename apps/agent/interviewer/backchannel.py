"""Mid-answer listening clips: audio only, never evidence (LLD 6.4)."""
import asyncio
import os
import random
import time
import wave
from pathlib import Path

CLIPS = Path(__file__).resolve().parents[1] / 'assets' / 'clips' / 'backchannel'
MIN_SPEECH_SECONDS, COOLDOWN_SECONDS = .7, 2.5


def seconds(clip):
    with wave.open(str(clip)) as audio:
        return audio.getnframes() / audio.getframerate()


class Backchannel:
    """Fed the candidate's voice activity; `play` puts a clip on its own track."""

    def __init__(self, play, *, settle=0.0, now=time.monotonic, draw=random.random):
        self.play, self.now, self.draw = play, now, draw
        self.enabled = os.getenv('BACKCHANNEL_ENABLED', 'true') == 'true'
        self.probability = float(os.getenv('BACKCHANNEL_PROBABILITY', '.8'))
        # Wait past the turn detector's own delay: a pause that ends the turn gets no clip.
        self.pause = max(float(os.getenv('BACKCHANNEL_PAUSE_MS', '400')) / 1000, settle)
        self.tail = float(os.getenv('ECHO_TAIL_MS', '300')) / 1000
        self.clips = sorted(CLIPS.glob('*.wav'))
        self.spoken, self.since, self.timer, self.last = 0.0, None, None, None
        self.played_at = self.deaf_until = float('-inf')

    def _cancel(self):
        if self.timer:
            self.timer.cancel()
        self.timer = None

    def deaf(self):
        """Echo guard: the clip's own sound must not count as the candidate speaking."""
        return self.now() < self.deaf_until

    def speech_started(self):
        if self.deaf():
            return
        self._cancel()
        self.since = self.now()

    def speech_stopped(self):
        if self.deaf():
            return
        if self.since is not None:
            self.spoken += self.now() - self.since
        self.since = None
        self._cancel()
        self.timer = asyncio.get_running_loop().call_later(self.pause, self._pause)

    def turn_ended(self):
        """The answer is over, so the acknowledgement and the reply follow instead."""
        self._cancel()
        self.spoken, self.since = 0.0, None

    def _pause(self):
        self.timer = None
        now = self.now()
        if (not self.enabled or not self.clips or self.spoken < MIN_SPEECH_SECONDS
                or now - self.played_at < COOLDOWN_SECONDS or self.draw() >= self.probability):
            return
        clip = random.choice([c for c in self.clips if c != self.last] or self.clips)
        self.last, self.played_at = clip, now
        self.deaf_until = now + seconds(clip) + self.tail
        self.play(clip)
