"""PROVIDER_PROFILE picks the speech and model adapters for a live interview."""
import os
import tomllib
from pathlib import Path
from types import SimpleNamespace

# Plugins register themselves on import, which LiveKit requires on the main thread.
from livekit.plugins import deepgram, google

from interviewer.providers.gemini import Gemini, Summariser

CONFIG = Path(__file__).resolve().parents[4] / 'config'


def load(name):
    if name != 'dev':
        raise ValueError('Only the dev profile has live interview providers.')
    return tomllib.loads((CONFIG / f'providers.{name}.toml').read_text())


def build(name, http_session=None):
    """Real providers; every key comes from the environment and is never logged."""
    config = load(name)
    llm = Gemini(config['llm'], os.environ['GEMINI_API_KEY'])
    return SimpleNamespace(
        config=config, llm=llm, summariser=Summariser(llm),
        stt=deepgram.STT(model=config['stt']['model'], language=config['stt']['language'],
                         api_key=os.environ['DEEPGRAM_API_KEY'], http_session=http_session),
        tts=google.TTS(voice_name=config['tts']['voice'], language=config['tts']['language'],
                       credentials_file=os.environ['GOOGLE_APPLICATION_CREDENTIALS']))
