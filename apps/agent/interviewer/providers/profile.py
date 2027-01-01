"""PROVIDER_PROFILE picks the speech and model adapters for a live interview."""
import os
import tomllib
from pathlib import Path
from types import SimpleNamespace

# Plugins register themselves on import, which LiveKit requires on the main thread.
from livekit.plugins import deepgram, google, sarvam

from interviewer.providers.gemini import Gemini, Summariser

CONFIG = Path(__file__).resolve().parents[4] / 'config'


def load(name):
    if name != 'dev':
        raise ValueError('Only the dev profile has live interview providers.')
    return tomllib.loads((CONFIG / f'providers.{name}.toml').read_text())


def build(name, http_session=None):
    """Real providers; validate choices before reading only their required keys."""
    config = load(name)
    listener, voice = config['stt'], config['tts']
    for role, choice, supported in (('stt', listener, ('sarvam', 'deepgram')),
                                     ('tts', voice, ('sarvam', 'google'))):
        if choice['provider'] not in supported:
            raise ValueError(f'Unknown {role} provider: {choice["provider"]}')

    def key(name):
        value = os.environ.get(name)
        if not value or not value.strip():
            raise ValueError(f'Set {name} for the configured provider.')
        return value

    # Resolve credentials first so a missing key fails before constructing any client.
    stt_key = key('SARVAM_API_KEY' if listener['provider'] == 'sarvam' else 'DEEPGRAM_API_KEY')
    tts_key = key('SARVAM_API_KEY' if voice['provider'] == 'sarvam' else 'GOOGLE_APPLICATION_CREDENTIALS')
    llm_key = key('GEMINI_API_KEY')
    if listener['provider'] == 'sarvam':
        # Manual flush lets LiveKit VAD/turn detection own the turn boundary. The plugin
        # sends silence every 30 idle seconds to avoid Sarvam's 60-second audio timeout.
        # LiveKit >=1.9.8 recreates failed streams (including mid-call socket closes).
        stt = sarvam.STTRealtime(model=listener['model'], language=listener['language'],
                                 endpointing='manual', api_key=stt_key, http_session=http_session)
    else:
        stt = deepgram.STT(model=listener['model'], language=listener['language'],
                           api_key=stt_key, http_session=http_session)
    if voice['provider'] == 'sarvam':
        tts = sarvam.TTS(model=voice['model'], speaker=voice['voice'],
                         target_language_code=voice['language'], api_key=tts_key,
                         http_session=http_session)
    else:
        tts = google.TTS(voice_name=voice['voice'], language=voice['language'],
                         credentials_file=tts_key)
    llm = Gemini(config['llm'], llm_key)
    return SimpleNamespace(config=config, llm=llm, summariser=Summariser(llm), stt=stt, tts=tts)
