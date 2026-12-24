"""Voice path proof: microphone audio to a spoken reply through a real LiveKit session.
New; closest test_turn.py replaces the whole audio edge, so it never runs the session,
the speech adapters' seams or the heard-text rule against LiveKit itself.
Credible regressions: a finished candidate turn that never reaches the turn path, a reply
that is spoken but not captioned or not recorded, listening clip echo becoming candidate
evidence, cut-off replies stored in full, speech
cost not counted, and a worker that accepts more calls than were booked.
Only the three providers and the room's audio devices are replaced.
"""
import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

from livekit import rtc
from livekit.agents import AgentSession, stt, tts
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS
from livekit.agents.voice import io

from interviewer import clock, entrypoint
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_turn import Model

ANSWER = 'I built the cache layer myself.'
PRICES = dict(stt=dict(provider='mock-stt', usd_per_minute=.6),
              tts=dict(provider='mock-tts', usd_per_million_characters=1e6))


class Listener(stt.STT):
    """Speech-to-text mock: five microphone frames become one finished utterance."""

    def __init__(self):
        super().__init__(capabilities=stt.STTCapabilities(streaming=True, interim_results=False))

    async def _recognize_impl(self, *args, **kwargs):
        raise NotImplementedError

    def stream(self, *, language=None, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        return Utterance(stt=self, conn_options=conn_options)


class Utterance(stt.RecognizeStream):
    async def _run(self):
        frames, kinds = 0, stt.SpeechEventType
        async for frame in self._input_ch:
            if not frame.data[0]:
                continue
            frames += 1
            if frames % 5 == 0:
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.START_OF_SPEECH))
                self._event_ch.send_nowait(stt.SpeechEvent(
                    type=kinds.FINAL_TRANSCRIPT, alternatives=[stt.SpeechData(language='en', text=ANSWER)]))
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.END_OF_SPEECH))


class Voice(tts.TTS):
    def __init__(self):
        super().__init__(capabilities=tts.TTSCapabilities(streaming=False), sample_rate=16000, num_channels=1)

    def synthesize(self, text, *, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        return Speech(tts=self, input_text=text, conn_options=conn_options)


class Speech(tts.ChunkedStream):
    async def _run(self, output):
        output.initialize(request_id='mock', sample_rate=16000, num_channels=1, mime_type='audio/pcm')
        output.push(b'\0\0' * 1600)
        output.flush()


class Microphone(io.AudioInput):
    def __init__(self):
        super().__init__(label='microphone')
        self.frames = asyncio.Queue()
        self.drained = asyncio.Event()

    async def __anext__(self):
        if self.frames.empty():
            self.drained.set()
        return await self.frames.get()

    def send_speech(self):
        self.drained.clear()
        for _ in range(5):
            self.frames.put_nowait(rtc.AudioFrame(b'\1\0' * 160, 16000, 1, 160))


class Speaker(io.AudioOutput):
    def __init__(self):
        super().__init__(label='speaker', capabilities=io.AudioOutputCapabilities(pause=False), sample_rate=16000)
        self.played = self.pending = 0.0

    async def capture_frame(self, frame):
        await super().capture_frame(frame)
        self.pending += frame.duration

    def flush(self):
        super().flush()
        self.played, done, self.pending = self.played + self.pending, self.pending, 0.0
        self.on_playback_finished(playback_position=done, interrupted=False)

    def clear_buffer(self):
        pass


class Captions(io.TextOutput):
    def __init__(self):
        super().__init__(label='captions', next_in_chain=None)
        self.text = ''

    async def capture_text(self, text):
        self.text += text

    def flush(self):
        pass


def test_microphone_audio_becomes_a_spoken_captioned_recorded_reply(tmp_path, monkeypatch):
    async def run():
        monkeypatch.setattr(clock, 'utcnow', lambda: datetime(2026, 12, 19, 12, tzinfo=timezone.utc))
        interview, model, clips = Session(dispatch(), tmp_path, Summariser()), Model(), []
        voice = AgentSession(stt=Listener(), tts=Voice(), vad=None, turn_handling=dict(turn_detection='stt'))
        microphone, speaker, captions = Microphone(), Speaker(), Captions()
        voice.input.audio, voice.output.audio, voice.output.transcription = microphone, speaker, captions
        interview.usage.append(dict(role='tts', provider='mock-tts', units=10, usd=10))  # from before a restart
        agent = entrypoint.wire(voice, interview, model, clips.append, PRICES)
        try:
            await voice.start(agent)
            agent.guard_microphone(voice)
            await agent.open()
            opening = f"Hello Test, I am the AI interviewer for the Engineer role. Describe your project."
            assert [line['text'] for line in interview.memory.transcript] == [opening]

            # The clip window is set by Backchannel, whose timing has its own tests.
            agent.listening.deaf_until = float('inf')
            microphone.send_speech()
            await asyncio.wait_for(microphone.drained.wait(), 2)
            agent.listening.deaf_until = float('-inf')
            microphone.send_speech()
            for _ in range(200):
                if len(interview.memory.transcript) == 3 and not agent.tasks:
                    break
                await asyncio.sleep(.05)

            lines = interview.memory.transcript
            assert [(line['speaker'], line['kind'], line['text'], line['interrupted']) for line in lines] == [
                ('ai', 'question', opening, False),
                ('candidate', 'answer', ANSWER, False),
                ('ai', 'question', 'What did you implement yourself?', False)]
            assert [call[0] for call in model.calls] == ['talker']          # a short answer skips the judge
            assert ANSWER in model.calls[0][1][1]['content']                 # the turn path read the heard words
            assert captions.text.replace(' ', '') == (opening + lines[2]['text']).replace(' ', '')
            assert speaker.played > 0 and len(clips) == 1 and clips[0].parent.name == 'ack'
            spoken = next(u for u in interview.usage if u['role'] == 'tts')
            assert spoken['provider'] == 'mock-tts' and spoken['usd'] == spoken['units']
            assert 8 <= spoken['units'] - len(opening + lines[2]['text']) <= 10
            assert [u['role'] for u in interview.usage].count('tts') == 1     # one running total per role
        finally:
            await voice.aclose()
            await interview.drain()
    asyncio.run(run())


def test_a_cut_off_reply_keeps_only_the_words_that_were_played():
    async def run():
        said = SimpleNamespace(type='message', text_content='What did you')
        tool = SimpleNamespace(type='function_call')

        async def handle(interrupted, items):
            return SimpleNamespace(interrupted=interrupted, chat_items=items)

        for interrupted, items, expected in ((True, [said, tool], 'What did you'), (True, [], ''),
                                             (False, [said], 'What did you implement yourself?')):
            audio = entrypoint.RoomAudio(SimpleNamespace(say=lambda text: handle(interrupted, items)), None)
            heard = await audio.speak('What did you implement yourself?')
            assert (heard.text, heard.interrupted) == (expected, interrupted)
    asyncio.run(run())


def test_the_worker_reports_full_at_booked_capacity(monkeypatch):
    server = SimpleNamespace(active_jobs=[])
    assert entrypoint.load(server) == 0
    server.active_jobs = [object()]
    assert entrypoint.load(server) == 1.0                                    # MAX_CONCURRENT_INTERVIEWS defaults to 1
    monkeypatch.setenv('MAX_CONCURRENT_INTERVIEWS', '2')
    assert entrypoint.load(server) == .5
    server.active_jobs = [object()] * 3
    assert entrypoint.load(server) == 1.0
