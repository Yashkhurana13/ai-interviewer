"""Fix sarvam-speech: speech choices are a runnable config contract.

Audit: real profile.build must start with only selected keys, reject bad choices,
and emit interim speech that a real LiveKit session can recover after a socket drop.
The session must meter Sarvam speech and the recorded voice-check must use streaming
STT. Batch-only transcription breaks that command; existing test_voice.py replaces
the adapters and does not run the recorded provider check.
Regression: hardcoded Deepgram/Google, batch Sarvam, or an SDK without stream recreation.
New; closest test_voice.py replaces profile.build, so cannot catch adapter selection or
transport failures. No production seam: config files and third-party HTTP/WS are the edges.
"""
import asyncio
import base64
import io
import json
import runpy
import wave
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import aiohttp
import av
import numpy as np
import pytest
from livekit import rtc
from livekit.agents import AgentSession
from livekit.plugins import deepgram, google

from interviewer import clock, entrypoint
from interviewer.providers import profile
from interviewer.session import Session

ROOT = Path(__file__).resolve().parents[3]
SPEECH = '''[stt]
provider = "sarvam"
model = "saaras:v4"
language = "en-IN"
usd_per_minute = 0.0054444444444444445
[tts]
provider = "sarvam"
model = "bulbul:v4-flash"
voice = "roopa_en_conversational"
language = "en-IN"
usd_per_million_characters = 22.22222222222222
'''


@pytest.fixture
def chosen(tmp_path, monkeypatch):
    for key in ('GEMINI_API_KEY', 'SARVAM_API_KEY', 'DEEPGRAM_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS'):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv('GEMINI_API_KEY', 'test-gemini-secret')
    text = (ROOT / 'config/providers.dev.toml').read_text()
    models = text[:text.index('[stt]')] + text[text.index('[llm.talker]'):]
    monkeypatch.setattr(profile, 'CONFIG', tmp_path)

    def write(speech=None):
        (tmp_path / 'providers.dev.toml').write_text(text if speech is None else models + '\n' + speech)
    write()
    return write


def test_profile_starts_selected_speech_services_with_only_their_keys(chosen, monkeypatch, caplog):
    async def run():
        monkeypatch.setenv('SARVAM_API_KEY', 'test-sarvam-secret')
        providers = profile.build('dev')
        try:
            assert providers.stt.model == 'saaras:v4'
            assert providers.tts.model == 'bulbul:v4-flash'
            assert providers.config['stt']['usd_per_minute'] == pytest.approx(.49 / 90)
            assert providers.config['tts']['usd_per_million_characters'] == pytest.approx(2000 / 90)
        finally:
            await providers.stt.aclose()
            await providers.tts.aclose()
            providers.llm.client.close()
        chosen(SPEECH.replace('provider = "sarvam"', 'provider = "deepgram"', 1)
               .replace('saaras:v4', 'nova-3').replace('provider = "sarvam"', 'provider = "google"')
               .replace('roopa_en_conversational', 'en-IN-Wavenet-D'))
        monkeypatch.delenv('SARVAM_API_KEY')
        monkeypatch.setenv('DEEPGRAM_API_KEY', 'test-deepgram-secret')
        monkeypatch.setenv('GOOGLE_APPLICATION_CREDENTIALS', '/not-opened-until-synthesis.json')
        providers = profile.build('dev')
        try:
            assert isinstance(providers.stt, deepgram.STT)
            assert isinstance(providers.tts, google.TTS)
        finally:
            await providers.stt.aclose()
            await providers.tts.aclose()
            providers.llm.client.close()
        assert 'test-sarvam-secret' not in caplog.text
        assert 'test-deepgram-secret' not in caplog.text
    asyncio.run(run())


def test_profile_reports_the_missing_selected_key_without_its_value(chosen, monkeypatch, caplog):
    with pytest.raises((ValueError, KeyError), match='SARVAM_API_KEY'):
        profile.build('dev')
    monkeypatch.setenv('SARVAM_API_KEY', 'do-not-log-this-secret')
    monkeypatch.delenv('GEMINI_API_KEY')
    with pytest.raises((ValueError, KeyError), match='GEMINI_API_KEY'):
        profile.build('dev')
    monkeypatch.setenv('GEMINI_API_KEY', 'test-gemini-secret')
    legacy = SPEECH.replace('provider = "sarvam"', 'provider = "deepgram"', 1).replace('provider = "sarvam"', 'provider = "google"')
    chosen(legacy)
    for key in ('DEEPGRAM_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS'):
        with pytest.raises(ValueError, match=key):
            profile.build('dev')
        monkeypatch.setenv(key, 'do-not-log-this-secret')
    assert 'do-not-log-this-secret' not in caplog.text


def test_profile_rejects_unknown_speech_provider_before_reading_keys(chosen, monkeypatch):
    for section in ('stt', 'tts'):
        speech = SPEECH.replace(f'[{section}]\nprovider = "sarvam"', f'[{section}]\nprovider = "typo"')
        chosen(speech)
        with pytest.raises(ValueError, match=f'Unknown {section} provider'):
            profile.build('dev')


class Socket:
    """Sarvam wire responses only; the installed SDK interprets them."""
    def __init__(self):
        self.messages = asyncio.Queue()
        self.closed = False
        self.close_code = None
        self.audio = asyncio.Event()
        self.controls = []
        self.messages.put_nowait(aiohttp.WSMessage(aiohttp.WSMsgType.TEXT, json.dumps({'event': 'session.begin'}), ''))

    def emit(self, data):
        self.messages.put_nowait(aiohttp.WSMessage(aiohttp.WSMsgType.TEXT, json.dumps(data), ''))

    async def receive(self, **kwargs):
        return await self.messages.get()

    async def send_bytes(self, data):
        self.audio.set()
        self.emit({'event': 'transcript.partial', 'text': 'I built the cache', 'language': 'en-IN'})

    async def send_str(self, data):
        event = json.loads(data)['event']
        self.controls.append(event)
        if event == 'speech_end':
            self.emit({'event': 'transcript.final', 'text': 'I built the cache.', 'language': 'en-IN'})
        elif event == 'end':
            self.emit({'event': 'session.end', 'audio_duration_s': .1})

    async def ping(self):
        self.messages.put_nowait(aiohttp.WSMessage(aiohttp.WSMsgType.PONG, b'', ''))

    async def pong(self, *args):
        pass

    async def close(self):
        self.closed = True


def encoded_silence():
    """An actual MP3 response, generated at runtime rather than a binary fixture."""
    result = io.BytesIO()
    with av.open(result, 'w', format='mp3') as container:
        stream = container.add_stream('libmp3lame', rate=22050)
        audio = av.AudioFrame.from_ndarray(np.zeros((1, 2205), dtype=np.int16), format='s16', layout='mono')
        audio.sample_rate = 22050
        for packet in stream.encode(audio):
            container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return base64.b64encode(result.getvalue()).decode()


class SynthesisSocket(Socket):
    def __init__(self):
        super().__init__()
        self.messages.get_nowait()  # TTS has no STT session.begin event.

    async def send_str(self, data):
        message = json.loads(data)
        if message['type'] == 'config':
            assert message['data']['model'] == 'bulbul:v4-flash'
            assert message['data']['speaker'] == 'roopa_en_conversational'
            assert message['data']['target_language_code'] == 'en-IN'
        elif message['type'] == 'flush':
            self.emit({'type': 'audio', 'data': {'audio': encoded_silence()}})
            self.emit({'type': 'event', 'data': {'event_type': 'final'}})


class Transport:
    def __init__(self):
        self.sockets = asyncio.Queue()
        self.opened = []
        self.synthesized = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    def post(self, *, url, json, **kwargs):
        assert url == 'https://api.sarvam.ai/text-to-speech'
        assert json['model'] == 'bulbul:v4-flash'
        assert json['speaker'] == 'roopa_en_conversational'
        self.synthesized.append(json['text'])
        class Response:
            status = 200

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def json(self):
                return {'request_id': 'synthesis', 'audios': [encoded_silence()]}
        return Response()

    async def ws_connect(self, url, **options):
        if '/text-to-speech/' in str(url):
            socket = SynthesisSocket()
            self.opened.append(socket)
            return socket
        query = parse_qs(urlparse(str(url)).query)
        assert query['model'] == ['saaras:v4']
        assert query['endpointing'] == ['manual']
        assert query['language_code'] == ['en-IN']
        socket = Socket()
        self.opened.append(socket)
        self.sockets.put_nowait(socket)
        return socket


def test_live_interview_hears_interim_and_final_speech_after_an_idle_close_or_network_drop(chosen, monkeypatch, tmp_path):
    async def run():
        monkeypatch.setenv('SARVAM_API_KEY', 'test-sarvam-secret')
        transport = Transport()
        providers = profile.build('dev', transport)
        voice = AgentSession(stt=providers.stt, tts=providers.tts, vad=None, turn_handling=dict(turn_detection='manual'))
        transcripts = asyncio.Queue()
        voice.on('user_input_transcribed', transcripts.put_nowait)
        from test_voice import Microphone, Speaker
        from test_controller import dispatch
        data = dispatch()
        data['endAt'] = (clock.utcnow() + timedelta(minutes=15)).isoformat()
        interview = Session(data, tmp_path, providers.summariser)
        agent = entrypoint.wire(voice, interview, providers.llm, providers.config)
        agent.ending = True  # Record input without asking Gemini for a reply in this transport trial.
        mic = Microphone()
        voice.input.audio = mic
        speaker = Speaker()
        voice.output.audio = speaker
        try:
            await voice.start(agent)
            speech = await voice.say('Tell me about your project.')
            await asyncio.wait_for(speech.wait_for_playout(), 3)
            assert speaker.played > 0
            for code in (1008, 1006, None):
                socket = await asyncio.wait_for(transport.sockets.get(), 3)
                for _ in range(4):
                    mic.send_speech(1000)
                partial = await asyncio.wait_for(transcripts.get(), 3)
                assert partial.transcript == 'I built the cache' and not partial.is_final
                # Only the caller's turn boundary may request a final in manual mode.
                assert 'speech_end' not in socket.controls
                committed = voice.commit_user_turn(skip_reply=True)
                while True:
                    final = await asyncio.wait_for(transcripts.get(), 3)
                    if final.is_final:
                        break
                assert final.transcript == 'I built the cache.'
                await asyncio.wait_for(committed, 3)
                if code is not None:
                    socket.messages.put_nowait(aiohttp.WSMessage(aiohttp.WSMsgType.CLOSE, code, 'socket closed'))
        finally:
            await voice.aclose()
            await providers.stt.aclose()
            await providers.tts.aclose()
            providers.llm.client.close()
            await interview.cancel()
        usage = {u['role']: u for u in interview.usage}
        assert usage['stt']['provider'] == usage['tts']['provider'] == 'sarvam'
        assert usage['stt']['units'] > 0
        assert usage['stt']['usd'] == pytest.approx(usage['stt']['units'] / 60 * .49 / 90)
        assert usage['tts']['units'] == len('Tell me about your project.')
        assert usage['tts']['usd'] == pytest.approx(usage['tts']['units'] / 1000 * 2 / 90)
        assert all(s.closed for s in transport.opened)
    asyncio.run(run())


def test_recorded_provider_check_uses_sarvam_streaming_with_only_selected_keys(chosen, monkeypatch, tmp_path):
    # New; closest test_voice.py exercises a call, not the recorded check's batch/live
    # API mismatch. Run main with real adapters and replace only third-party responses.
    async def run():
        from google.genai import models, types
        chosen(SPEECH)
        monkeypatch.setenv('SARVAM_API_KEY', 'test-sarvam-secret')
        command = runpy.run_path(str(ROOT / 'scripts/voice-check.py'))
        main = command['main']
        report = tmp_path / 'provider-check.md'
        fixture = tmp_path / 'contracts/fixtures/dispatch.json'
        fixture.parent.mkdir(parents=True)
        fixture.write_text((ROOT / 'contracts/fixtures/dispatch.json').read_text())
        monkeypatch.setitem(main.__globals__, 'ROOT', tmp_path)
        monkeypatch.setitem(main.__globals__, 'REPORT', report)
        speech = tmp_path / 'speech'
        speech.mkdir()
        with wave.open(str(speech / 'candidate.wav'), 'wb') as clip:
            clip.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
            clip.writeframes(b'\0\0' * 3200)
        (speech / 'candidate.txt').write_text('I built the cache.')
        transport = Transport()
        monkeypatch.setitem(main.__globals__, 'aiohttp', SimpleNamespace(ClientSession=lambda: transport))

        async def generate(*args, **kwargs):
            return types.GenerateContentResponse(
                candidates=[types.Candidate(content=types.Content(parts=[types.Part(text=json.dumps({'step': 'CONTINUE', 'reply': 'You built the cache. What did you measure?'}))]))],
                usage_metadata=types.GenerateContentResponseUsageMetadata(prompt_token_count=2, candidates_token_count=3))
        monkeypatch.setattr(models.AsyncModels, 'generate_content', generate)
        await asyncio.wait_for(main(speech), 5)
        result = report.read_text()
        assert 'sarvam saaras:v4 (en-IN)' in result
        assert 'sarvam roopa_en_conversational' in result
        assert '0.0% (0 of 4 words)' in result
        assert '(1 succeeded, 0 failed)' in result
        assert '(1 with audio, 0 failed)' in result
        assert 'livekit-plugins-sarvam' in result
        assert transport.synthesized == ['You built the cache. What did you measure?']
        assert all(s.closed for s in transport.opened)
    asyncio.run(run())
