"""Recorded provider check for the dev profile (LLD 13, decision 0013).

Run from apps/agent, with the three dev-profile keys in the environment:

    uv run python ../../scripts/voice-check.py SPEECH_DIR

Set GEMINI_API_KEY, DEEPGRAM_API_KEY, and GOOGLE_APPLICATION_CREDENTIALS.
Keep the credentials and SPEECH_DIR outside the checkout.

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
import math
import re
import statistics
import sys
import time
import wave
from datetime import datetime, timedelta, timezone
from importlib.metadata import version
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/agent'))

import aiohttp
from livekit import rtc

from interviewer.backchannel import CLIPS
from interviewer.entrypoint import ENDPOINT_SECONDS
from interviewer.providers import profile
from interviewer.session import Session
from interviewer.turn import REPEAT, Turn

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
    references = [words(clip.with_suffix('.txt').read_text()) for clip in clips]
    if not all(references):
        raise SystemExit('Every speech sample needs a nonempty human-corrected reference.')
    model_ms = {role: [] for role in ('judge', 'frontier', 'talker')}
    failed = dict.fromkeys(model_ms, 0)
    errors = spoken = seconds = characters = echo_seconds = echo_words = 0
    batch_stt_ms, voice_ms, starts = [], [], []
    async with aiohttp.ClientSession() as http:
        providers = profile.build('dev', http)
        prices = providers.config
        with TemporaryDirectory() as backup:
            interview = Session(dispatch, backup, providers.summariser)
            turn = Turn(interview, providers.llm, None)
            try:
                for clip, said in zip(clips, references):
                    audio, length = frame(clip)
                    started = time.monotonic()
                    heard = (await providers.stt.recognize(audio)).alternatives[0].text
                    batch_stt_ms.append((time.monotonic() - started) * 1000)
                    errors += word_errors(said, words(heard))
                    spoken += len(said)
                    seconds += length

                    # Probe each role independently with the live prompts, limits and validation.
                    for role, timings in model_ms.items():
                        started = time.monotonic()
                        reply = await turn._call(role, heard, 'continue')
                        timings.append((time.monotonic() - started) * 1000)
                        failed[role] += int(reply is None)
                        if role == 'talker':
                            text = reply.text if reply else REPEAT
                    started = time.monotonic()
                    first_ms = None
                    async with providers.tts.synthesize(text) as speech:
                        async for chunk in speech:
                            if first_ms is None and chunk.frame.samples_per_channel:
                                first_ms = (time.monotonic() - started) * 1000
                    characters += len(text)
                    if first_ms is not None:
                        voice_ms.append(first_ms)
                        starts.append(model_ms['talker'][-1] + first_ms + ENDPOINT_SECONDS * 1000)

                listening_clips = sorted(CLIPS.glob('*.wav'))
                for clip in listening_clips:
                    audio, length = frame(clip, volume)
                    heard = (await providers.stt.recognize(audio)).alternatives[0].text
                    echo_seconds += length
                    echo_words += int(bool(heard.strip()))
            finally:
                await interview.cancel()
        usd = sum(item['usd'] for item in interview.usage)
    usd += (seconds + echo_seconds) / 60 * prices['stt']['usd_per_minute']
    usd += characters / 1e6 * prices['tts']['usd_per_million_characters']
    starts.sort()
    start_percentiles = (
        ' / '.join(f'{value:.0f}' for value in (
            statistics.median(starts), starts[math.ceil(.9 * len(starts)) - 1],
            starts[math.ceil(.95 * len(starts)) - 1]))
        if starts else 'no audio'
    )
    role_results = ''.join(
        f'| {role.capitalize()} request, median and failures | {statistics.median(times):.0f} ms; '
        f'{failed[role]} of {len(times)} failed |\n' for role, times in model_ms.items()
    )
    packages = ', '.join(
        f'{name} {version(name)}' for name in
        ('livekit-agents', 'livekit-plugins-deepgram', 'livekit-plugins-google', 'google-genai')
    )
    REPORT.write_text(f'''# Provider check: dev profile

Status: measured on {datetime.now(timezone.utc):%Y-%m-%d} with `scripts/voice-check.py`.
Test speech: {len(clips)} consented recordings, {seconds:.0f} seconds. No speech or transcript text is kept here.

Adapter versions: {packages}.

| Choice | Value |
|---|---|
| Speech to text | {prices['stt']['provider']} {prices['stt']['model']} ({prices['stt']['language']}) |
| Models | {', '.join(f"{role}: {choice['model']}" for role, choice in prices['llm'].items())} |
| Voice | {prices['tts']['provider']} {prices['tts']['voice']} |

| Measure | Result |
|---|---|
| Word error rate, Indian English | {errors / max(spoken, 1):.1%} ({errors} of {spoken} words) |
| Estimated talker + TTS start, p50 / p90 / p95 | {start_percentiles} ms ({len(starts)} samples, {len(clips) - len(starts)} with no audio) |
| Batch transcription request, median | {statistics.median(batch_stt_ms):.0f} ms |
{role_results}| Listening clips recognized as words at volume {volume} | {echo_words} of {len(listening_clips)} |
| Estimated list-price cost of this check | US${usd:.4f} |

The reply estimate adds the configured minimum pause ({ENDPOINT_SECONDS * 1000:.0f} ms)
to the talker request and synthesis time to the first audio frame. Batch transcription
is timed separately because it sends an entire file; a call streams the microphone.
The estimate excludes LiveKit transport, the acknowledgement, the turn detector and
any judge or frontier request in the reply path. The echo probe sends the clip audio
directly to the transcriber. Actual reply start and acoustic echo still need the room check.
''')
    print(f'Wrote {REPORT.relative_to(ROOT)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    asyncio.run(main(sys.argv[1]))
