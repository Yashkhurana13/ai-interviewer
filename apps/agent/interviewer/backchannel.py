"""Mid-answer listening clips: audio only, never evidence (LLD 6.4)."""
import asyncio
import os
import random
import time
import wave
from pathlib import Path

import numpy as np
from livekit import rtc

CLIPS = Path(__file__).resolve().parents[1] / 'assets' / 'clips' / 'backchannel'
MIN_SPEECH_SECONDS, COOLDOWN_SECONDS = .7, 2.5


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
        self.played_at = self.echo_until = float('-inf')
        self.reference = None
        self.windows = {}

    def _cancel(self):
        if self.timer:
            self.timer.cancel()
        self.timer = None

    def speech_started(self, at):
        self._cancel()
        self.since = at

    def speech_stopped(self, at):
        if self.since is not None:
            self.spoken += max(0, at - self.since)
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
        with wave.open(str(clip)) as audio:
            rate = audio.getframerate()
            samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype='<i2').astype(float)
        self.reference = samples, rate
        self.windows.clear()
        self.last, self.played_at = clip, now
        self.echo_until = now + len(samples) / rate + self.tail
        self.play(clip)

    def filter_audio(self, frame):
        """Subtract a matching clip waveform and leave unrelated microphone sound intact."""
        n, rate = frame.samples_per_channel, frame.sample_rate
        if self.now() >= self.echo_until or not n:
            return frame
        key = rate, n
        if key not in self.windows:
            samples, clip_rate = self.reference
            if rate != clip_rate:
                samples = np.interp(np.arange(0, len(samples), clip_rate / rate),
                                    np.arange(len(samples)), samples)
            # Padding also matches frames that overlap either edge of the clip.
            reference = np.pad(samples, n - 1)
            cumulative = np.concatenate(([0.0], np.cumsum(reference ** 2)))
            self.windows[key] = reference, cumulative[n:] - cumulative[:-n]
        reference, energy = self.windows[key]
        output = np.asarray(frame.data).reshape(n, frame.num_channels).astype(float)
        changed = False
        for channel in output.T:
            dot = np.correlate(reference, channel, mode='valid')
            correlation = np.abs(dot) / np.sqrt(np.maximum(energy * (channel @ channel), 1))
            offset = int(np.argmax(correlation))
            if correlation[offset] >= .85 and energy[offset] > 0:
                channel -= (dot[offset] / energy[offset]) * reference[offset:offset + n]
                changed = True
        if not changed:
            return frame
        pcm = np.rint(output).clip(-32768, 32767).astype('<i2').tobytes()
        return rtc.AudioFrame(pcm, rate, frame.num_channels, n)
