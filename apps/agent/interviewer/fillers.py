"""Pre-recorded acknowledgements are audio only, never evidence."""
from pathlib import Path

CLIPS = Path(__file__).resolve().parents[1] / 'assets' / 'clips' / 'ack'


class Fillers:
    def __init__(self):
        self.cursor = 0

    def pick(self):
        clips = ('okay.wav', 'understood.wav')
        clip = CLIPS / clips[self.cursor % len(clips)]
        self.cursor += 1
        return clip
