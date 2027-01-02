"""Fix introduction-first: actual Sarvam socket query and selected voice contract.
Audit: vocabulary must reach STT and exclude contact fields, duplicates and overflow.
Regression: absent binding, unbounded resume strings or wrong configured speaker.
New; closest test_speech_providers.py proves reconnects, not dispatch vocabulary.
Only HTTP/WebSocket transport is replaced; no production test seam.
"""
import asyncio
import json
from urllib.parse import parse_qs, urlparse

from livekit import rtc
from livekit.agents import AgentSession

from interviewer import entrypoint
from interviewer.providers import profile
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_speech_providers import Transport


class VocabularyTransport(Transport):
    async def ws_connect(self, url, **options):
        self.query = parse_qs(urlparse(str(url)).query)
        return await super().ws_connect(url, **options)


def test_sarvam_receives_bounded_resume_and_topic_names_without_contacts(tmp_path, monkeypatch):
    async def run():
        monkeypatch.setenv('SARVAM_API_KEY', 'test-key')
        monkeypatch.setenv('GEMINI_API_KEY', 'test-key')
        data = dispatch()
        data['resumeSummary'] = {'text': 'Email: owner@private.test\nPhone: +91 98765 43210\n'
                                 'Address: 42 Secret Street, Bengaluru\n42 SunValley\nBengaluru 560001\n'
                                 'Company: KnackLabs\nProducts: Gantry, Screenly\n'
                                 'Technologies: Python, PostgreSQL, python\n'
                                 + 'Product: ' + 'A' * 64 + ', ' + 'B' * 65 + '\n'}
        data['plan']['topics'][0]['competencies'] = ['Distributed systems', 'Python']
        data['plan']['topics'][1]['competencies'] = [f'Technology{n}' for n in range(40)]
        transport = VocabularyTransport()
        providers = profile.build('dev', transport)
        voice = AgentSession(stt=providers.stt, tts=providers.tts)
        session = Session(data, tmp_path, Summariser())
        entrypoint.wire(voice, session, providers.llm, providers.config)
        try:
            async with providers.stt.stream() as stream:
                stream.push_frame(rtc.AudioFrame(b'\0\0' * 320, 16000, 1, 320))
                await asyncio.wait_for(transport.sockets.get(), 3)
                terms = json.loads(transport.query.get('keyterms', ['[]'])[0])
                assert {'KnackLabs', 'Gantry', 'Screenly', 'Python', 'PostgreSQL', 'Distributed systems'} <= set(terms)
                # Extend this transport owner: the provider accepts 64-character
                # terms, but an unbounded resume name can break its whole query.
                assert 'A' * 64 in terms and 'B' * 65 not in terms
                assert all(len(term) <= 64 for term in terms)
                assert len(terms) <= 30
                assert len({term.casefold() for term in terms}) == len(terms)
                assert not any(word in ' '.join(terms) for word in
                               ('private', '98765', 'Secret', 'SunValley', 'Bengaluru', 'owner', 'Email', 'Phone'))
        finally:
            await voice.aclose()
            await providers.stt.aclose()
            await providers.tts.aclose()
            providers.llm.client.close()
            await session.cancel()
    asyncio.run(run())


def test_dev_profile_uses_the_owner_selected_speaker():
    assert profile.load('dev')['tts']['voice'] == 'roopa_en_conversational'
