"""Recorded provider check for the dev profile (LLD 13, decision 0013).

Run from apps/agent, with the configured providers' keys in the environment:

    uv run python ../../scripts/voice-check.py SPEECH_DIR

The default dev profile needs GEMINI_API_KEY and SARVAM_API_KEY.
Deepgram STT instead needs DEEPGRAM_API_KEY; Google TTS needs GOOGLE_APPLICATION_CREDENTIALS.
Keep the credentials and SPEECH_DIR outside the checkout.

SPEECH_DIR holds consenting volunteers' test speech: mono 16-bit WAV files, each
with a .txt file of the same name holding the words that were read. Nothing from
those files is written to the report; only numbers are.

It measures, with the real providers named in config/providers.dev.toml:
transcription accuracy on Indian English, how long a reply takes to start,
whether listening-clip audio reaches STT before or after the worker's microphone guard,
and what the measured usage costs at list price.
"""
import array
import asyncio
import json
import math
import os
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
from livekit.agents import stt

from interviewer.backchannel import Backchannel, CLIPS
from interviewer.entrypoint import ENDPOINT_SECONDS, GuardedMicrophone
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


def frames(audio, volume):
    samples = array.array('h', audio.data)
    scaled = array.array('h', (int(sample * volume) for sample in samples))
    chunk_size = audio.sample_rate // 50
    for offset in range(0, len(scaled), chunk_size):
        part = scaled[offset:offset + chunk_size]
        if part:
            yield rtc.AudioFrame(part.tobytes(), audio.sample_rate, audio.num_channels, len(part))


class AudioSource:
    def __init__(self, audio, volume):
        self.frames = list(frames(audio, volume))
        self.index = 0

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self.index >= len(self.frames):
            raise StopAsyncIteration
        result = self.frames[self.index]
        self.index += 1
        return result


async def transcribe(listener, audio):
    """Use the configured live stream, including manual end-of-turn, for each clip."""
    if listener.capabilities.offline_recognize:
        result = await listener.recognize(audio)
        return result.alternatives[0].text if result.alternatives else ''
    async with listener.stream() as stream:
        for part in frames(audio, 1.0):
            stream.push_frame(part)
        stream.end_input()
        async def collect():
            return ' '.join([event.alternatives[0].text async for event in stream
                             if event.type == stt.SpeechEventType.FINAL_TRANSCRIPT and event.alternatives])
        return await asyncio.wait_for(collect(), timeout=30)


async def guarded_clip_trial(path, volume, providers):
    """Play one real clip window, then compare raw and worker-guarded STT."""
    played = asyncio.Event()
    now = lambda: 100.0
    listening = Backchannel(lambda _: played.set(), settle=0, now=now, draw=lambda: 0)
    listening.clips = [Path(path)]
    listening.speech_started(100.0)
    listening.speech_stopped(100.8)
    await asyncio.wait_for(played.wait(), timeout=2)

    audio, duration = frame(path, volume)
    raw_frames = list(frames(audio, 1.0))
    raw_audio = rtc.combine_audio_frames(raw_frames)
    source = AudioSource(audio, 1.0)
    microphone = GuardedMicrophone(source, listening)
    guarded_frames = []
    async for item in microphone:
        guarded_frames.append(item)
    guarded_audio = rtc.combine_audio_frames(guarded_frames)

    raw_failed = guarded_failed = False
    raw_text = guarded_text = ''
    try:
        raw_text = await transcribe(providers.stt, raw_audio)
    except Exception:
        raw_failed = True
    try:
        guarded_text = await transcribe(providers.stt, guarded_audio)
    except Exception:
        guarded_failed = True
    return duration, bool(raw_text.strip()), bool(guarded_text.strip()), raw_failed, guarded_failed


async def main(speech_dir, volume=None):
    clips = sorted(Path(speech_dir).glob('*.wav'))
    if not clips:
        raise SystemExit('No .wav files found. See the top of this file.')
    dispatch = json.loads((ROOT / 'contracts/fixtures/dispatch.json').read_text())
    dispatch['endAt'] = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    references = [words(clip.with_suffix('.txt').read_text()) for clip in clips]
    if not all(references):
        raise SystemExit('Every speech sample needs a nonempty human-corrected reference.')
    volume = float(volume if volume is not None else os.getenv('BACKCHANNEL_VOLUME', '.6'))
    model_ms = {role: [] for role in ('judge', 'frontier', 'talker')}
    failed = dict.fromkeys(model_ms, 0)
    errors = spoken = seconds = characters = echo_seconds = 0
    echo_raw_detected = echo_guarded_detected = 0
    echo_raw_results = echo_guarded_results = 0
    echo_raw_failed = echo_guarded_failed = echo_trial_failed = 0
    stt_ms, stt_failed, voice_ms, tts_failed, starts = [], 0, [], 0, []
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
                    try:
                        heard = await transcribe(providers.stt, audio)
                    except Exception:
                        heard = ''
                        stt_failed += 1
                    stt_ms.append((time.monotonic() - started) * 1000)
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
                    try:
                        async with providers.tts.synthesize(text) as speech:
                            async for chunk in speech:
                                if first_ms is None and chunk.frame.samples_per_channel:
                                    first_ms = (time.monotonic() - started) * 1000
                    except Exception:
                        tts_failed += 1
                    characters += len(text)
                    if first_ms is not None:
                        voice_ms.append(first_ms)
                        starts.append(model_ms['talker'][-1] + first_ms + ENDPOINT_SECONDS * 1000)

                listening_clips = sorted(CLIPS.glob('*.wav'))
                for clip in listening_clips:
                    try:
                        length, raw_detected, guarded_detected, raw_failed, guarded_failed = (
                            await guarded_clip_trial(clip, volume, providers))
                        echo_seconds += length * 2
                        echo_raw_results += int(not raw_failed)
                        echo_guarded_results += int(not guarded_failed)
                        echo_raw_detected += int(raw_detected)
                        echo_guarded_detected += int(guarded_detected)
                        echo_raw_failed += int(raw_failed)
                        echo_guarded_failed += int(guarded_failed)
                    except Exception:
                        echo_trial_failed += 1
            finally:
                await interview.cancel()
                await providers.stt.aclose()
                await providers.tts.aclose()
                providers.llm.client.close()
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
        f'| {role.capitalize()} request, median and failures | '
        f'{statistics.median(times):.0f} ms; {failed[role]} of {len(times)} failed |\n'
        for role, times in model_ms.items() if times
    )
    role_results += ''.join(
        f'| {role.capitalize()} request, median and failures | n/a; 0 of {len(clips)} failed |\n'
        for role, times in model_ms.items() if not times
    )
    stt_median = f'{statistics.median(stt_ms):.0f}' if stt_ms else 'n/a'
    tts_median = f'{statistics.median(voice_ms):.0f}' if voice_ms else 'n/a'
    packages = ', '.join(
        f'{name} {version(name)}' for name in
        dict.fromkeys(('livekit-agents', 'google-genai',
                       f"livekit-plugins-{prices['stt']['provider']}",
                       f"livekit-plugins-{prices['tts']['provider']}"))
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
| Estimated talker + TTS start, p50 / p90 / p95 | {start_percentiles} ms ({len(starts)} samples with first audio, {len(clips) - len(starts)} with no audio) |
| Transcription request, median | {stt_median} ms ({len(clips) - stt_failed} succeeded, {stt_failed} failed) |
{role_results}
| Listening clip STT results with words, raw at configured volume | {echo_raw_detected} of {echo_raw_results} results; {echo_raw_failed} failed requests |
| Listening clip STT results with words, through worker guard | {echo_guarded_detected} of {echo_guarded_results} results; {echo_guarded_failed} failed requests |
| Listening clip guard trials that could not run | {echo_trial_failed} of {len(listening_clips)} |
| TTS first audio frame, median | {tts_median} ms ({len(voice_ms)} with audio, {tts_failed} failed) |
| Estimated list-price cost of this check | US${usd:.4f} |

The reply estimate adds the configured minimum pause ({ENDPOINT_SECONDS * 1000:.0f} ms)
to the talker request and synthesis time to the first audio frame. Transcription
is timed separately because it submits a recorded clip; a call streams the microphone.
The estimate excludes LiveKit transport, the acknowledgement, and the turn detector.
The echo probe compares raw clip audio with audio passed through the worker's guard.
It sends both forms to the transcriber at the configured playback volume. Each line
reports nonempty STT results among successful requests and counts failed requests separately.
The cost estimate applies list prices to submitted STT audio, returned model tokens,
and requested TTS characters. Providers may bill failed requests differently.
Actual acoustic echo through a room speaker and microphone still needs the room check.
''')
    print(f'Wrote {REPORT.relative_to(ROOT)}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    asyncio.run(main(sys.argv[1]))
