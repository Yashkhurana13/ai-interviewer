"""PROVIDER_PROFILE picks the speech and model adapters for a live interview."""
import os
import re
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


def keyterms(dispatch):
    """Bias names, not the whole resume. Contact lines never become vocabulary.

    ponytail: conservative labels and name shapes miss some prose names; richer
    extraction belongs in the existing resume parser if measured misses need it.
    """
    terms, seen = [], set()
    private = re.compile(r'@|https?://|\b(email|e-mail|phone|mobile|contact|address|street|road|lane|avenue|zip|postcode|residence)\b|(?:\d[\s()+.-]*){7}', re.I)

    def add(value):
        value = value.strip(' \t.-:')
        if (not value or len(value) > 80 or len(value.split()) > 6 or private.search(value)
                or not re.fullmatch(r"[\w .+#/&()-]+", value) or value.casefold() in seen):
            return
        seen.add(value.casefold())
        terms.append(value)

    labels = r'technolog(?:y|ies)|skills|tech stack|tools|frameworks|languages|compan(?:y|ies)|employer|products?'

    def resume(value, label=''):
        if isinstance(value, dict):
            for key, child in value.items():
                if re.fullmatch(labels, key, re.I) or key == 'text':
                    resume(child, key)
        elif isinstance(value, list):
            for child in value:
                resume(child, label)
        elif isinstance(value, str):
            for line in value.splitlines():
                if private.search(line):
                    continue
                match = re.match(rf'\s*(?:{labels})\s*[:|–-]\s*(.+)', line, re.I)
                if match or re.fullmatch(labels, label, re.I):
                    for name in re.split(r'[,;|•]|\s+and\s+', match[1] if match else line):
                        add(name)
                elif re.search(r'\b(work(?:ed|ing)?|built|developed|engineer|developer|using|stack)\b', line, re.I):
                    # Only experience prose, never an unlabelled personal header.
                    for name in re.findall(r'\b(?:[A-Z][a-z]+){2,}[A-Za-z]*\b', line):
                        add(name)
                    for name in re.findall(r'\bat\s+([A-Z][\w.+#-]*(?:\s+[A-Z][\w.+#-]*){0,2})', line):
                        add(name)
    resume(dispatch['resumeSummary'])
    for topic in dispatch['plan']['topics']:
        for name in topic['competencies']:
            add(name)
    return terms[:30]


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
