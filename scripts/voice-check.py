"""Recorded provider check for the dev profile (LLD 13, decision 0013).

Run from apps/agent, with the three dev-profile keys in the environment:

    uv run python ../../scripts/voice-check.py SPEECH_DIR

SPEECH_DIR holds consenting volunteers' test speech: mono 16-bit WAV files, each
with a .txt file of the same name holding the words that were read. Nothing from
those files is written to the report; only numbers are.

It measures, with the real providers named in config/providers.dev.toml:
transcription accuracy on Indian English, how long a reply takes to start,
what the transcriber hears when a listening clip leaks into the microphone,
and what the measured usage costs at list price.
"""
import array
import asyncio
import json
import re
import statistics
import sys
import time
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/agent'))

import aiohttp
from livekit import rtc

from interviewer.backchannel import CLIPS
from interviewer.entrypoint import ENDPOINT_SECONDS
from interviewer.providers import profile
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from interviewer.turn import TOOLS, Turn

REPORT = ROOT / 'docs/evidence/PROTO/provider-check.md'


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


def word_errors(said, heard):
    """Word-level edit distance: substitutions, insertions and deletions."""
    row = list(range(len(heard) + 1))
    for i, expected in enumerate(said, 1):
        previous, row[0] = row[0], i
        for j, got in enumerate(heard, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (expected != got))
    return row[-1]


def frame(path, volume=1.0):
    with wave.open(str(path)) as audio:
        if audio.getnchannels() != 1 or audio.getsampwidth() != 2:
            raise ValueError(f'{path.name} must be mono 16-bit WAV.')
        samples = array.array('h', audio.readframes(audio.getnframes()))
        quieter = array.array('h', (int(sample * volume) for sample in samples))
        return rtc.AudioFrame(quieter.tobytes(), audio.getframerate(), 1, len(quieter)), len(quieter) / audio.getframerate()


async def main(speech_dir, volume=.6):
    clips = sorted(Path(speech_dir).glob('*.wav'))
    if not clips:
        raise SystemExit('No .wav files found. See the top of this file.')
    dispatch = json.loads((ROOT / 'contracts/fixtures/dispatch.json').read_text())
    dispatch['endAt'] = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    async with aiohttp.ClientSession() as http:
        providers = profile.build('dev', http)
        prices, interview = providers.config, Session(dispatch, Path(speech_dir) / '.backup', Summariser())
        turn = Turn(interview, providers.llm, None)
        errors = spoken = seconds = characters = usd = 0
        model_ms, voice_ms = [], []
        for clip in clips:
            audio, length = frame(clip)
            heard = (await providers.stt.recognize(audio)).alternatives[0].text
            said = words(clip.with_suffix('.txt').read_text())
            errors, spoken, seconds = errors + word_errors(said, words(heard)), spoken + len(said), seconds + length
            started = time.monotonic()
            reply = await providers.llm.complete('talker', turn._messages('talker', heard, 'continue', None),
                                                 tools=TOOLS, max_tokens=160)
            model_ms.append((time.monotonic() - started) * 1000)
            usd, characters = usd + reply.usd, characters + len(reply.text)
            started = time.monotonic()
            async for _ in providers.tts.synthesize(reply.text or 'Could you say that once more?'):
                voice_ms.append((time.monotonic() - started) * 1000)
                break
        leaked = {clip.name: (await providers.stt.recognize(frame(clip, volume)[0])).alternatives[0].text
                  for clip in sorted(CLIPS.glob('*.wav'))}
        await interview.cancel()
    usd += seconds / 60 * prices['stt']['usd_per_minute'] + characters / 1e6 * prices['tts']['usd_per_million_characters']
    starts = sorted(m + v + ENDPOINT_SECONDS * 1000 for m, v in zip(model_ms, voice_ms))
    REPORT.write_text(f'''# Provider check: dev profile

Status: measured on {datetime.now(timezone.utc):%Y-%m-%d} with `scripts/voice-check.py`.
Test speech: {len(clips)} consented recordings, {seconds:.0f} seconds. No speech or transcript text is kept here.

| Choice | Value |
|---|---|
| Speech to text | {prices['stt']['provider']} {prices['stt']['model']} ({prices['stt']['language']}) |
| Models | {', '.join(f"{role}: {choice['model']}" for role, choice in prices['llm'].items())} |
| Voice | {prices['tts']['provider']} {prices['tts']['voice']} |

| Measure | Result |
|---|---|
| Word error rate, Indian English | {errors / max(spoken, 1):.1%} ({errors} of {spoken} words) |
| Reply start after the candidate stops, median | {statistics.median(starts):.0f} ms |
| Reply start, slowest | {starts[-1]:.0f} ms |
| of which: end-of-turn wait | {ENDPOINT_SECONDS * 1000:.0f} ms (fixed) |
| of which: model, median | {statistics.median(model_ms):.0f} ms |
| of which: first sound from the voice, median | {statistics.median(voice_ms):.0f} ms |
| Listening clips heard as words at volume {volume} | {sum(bool(text.strip()) for text in leaked.values())} of {len(leaked)} |
| Cost of these {len(clips)} turns at list price | US${usd:.4f} (US${usd / len(clips):.4f} a turn) |

Not measured here: echo through a real loudspeaker and microphone, and a whole 15-minute call.
Both belong to the real volunteer interview.
''')
    print(f'Wrote {REPORT.relative_to(ROOT)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    asyncio.run(main(sys.argv[1]))
