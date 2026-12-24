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
import json
import time
import wave
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from livekit import rtc
from livekit.agents import Agent, AgentSession, stt, tts
from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS
from livekit.agents.voice import io

from interviewer import clock, entrypoint
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_turn import Model

ANSWER = 'I built the cache layer myself.'
CONTINUATION = 'It handled writes too.'
LAST_WORDS = 'I also led the migration.'
PRICES = dict(stt=dict(provider='mock-stt', usd_per_minute=.6),
              tts=dict(provider='mock-tts', usd_per_million_characters=1e6))


class Listener(stt.STT):
    """Speech-to-text mock: five microphone frames become one finished utterance."""

    def __init__(self):
        super().__init__(capabilities=stt.STTCapabilities(streaming=True, interim_results=False))
        self.boundaries = []

    async def _recognize_impl(self, *args, **kwargs):
        raise NotImplementedError

    def stream(self, *, language=None, conn_options=DEFAULT_API_CONNECT_OPTIONS):
        return Utterance(stt=self, conn_options=conn_options)


class Utterance(stt.RecognizeStream):
    async def _run(self):
        frames, kinds = [], stt.SpeechEventType
        async for frame in self._input_ch:
            data = np.asarray(frame.data).astype(float)
            if np.max(np.abs(data)) < 10:
                continue
            frames.append(round(float(data.mean())))
            if len(frames) == 5:
                start, end = time.time() - 1, time.time() - .1
                if frames == [1000] * 5:
                    text = ANSWER
                elif frames == [-1500] * 5:
                    text = CONTINUATION
                elif frames == [-2000] * 5:
                    text = LAST_WORDS
                else:
                    text = 'mm-hmm'
                self._stt.boundaries.append((start, end))
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.START_OF_SPEECH, speech_start_time=start))
                self._event_ch.send_nowait(stt.SpeechEvent(
                    type=kinds.FINAL_TRANSCRIPT, alternatives=[stt.SpeechData(language='en', text=text)]))
                self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.END_OF_SPEECH, speech_end_time=end))
                frames.clear()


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

    async def __anext__(self):
        return await self.frames.get()

    def send_speech(self, value):
        for _ in range(5):
            self.frames.put_nowait(rtc.AudioFrame(value.to_bytes(2, 'little', signed=True) * 240, 24000, 1, 240))

    def send_echo(self, config):
        with wave.open(str(config.source), 'rb') as clip:
            samples = np.frombuffer(clip.readframes(5 * 240), dtype='<i2')
        samples = (samples * config.volume).astype('<i2')
        for offset in range(0, len(samples), 240):
            self.frames.put_nowait(rtc.AudioFrame(samples[offset:offset + 240].tobytes(), 24000, 1, 240))


class Speaker(io.AudioOutput):
    def __init__(self):
        super().__init__(label='speaker', capabilities=io.AudioOutputCapabilities(pause=False), sample_rate=16000)
        self.played = self.pending = 0.0
        self.started = asyncio.Event()

    async def capture_frame(self, frame):
        await super().capture_frame(frame)
        if not self.pending:
            self.on_playback_started(created_at=time.time())
        self.started.set()
        self.pending += frame.duration

    def flush(self):
        super().flush()
        self.played, done, self.pending = self.played + self.pending, self.pending, 0.0
        self.on_playback_finished(playback_position=done, interrupted=False)

    def clear_buffer(self):
        pass


class InterruptingSpeaker(Speaker):
    def __init__(self, cutoff_sample, advanced_text):
        super().__init__()
        self.cutoff_sample = cutoff_sample
        self.advanced_text = advanced_text
        self.cutoff = asyncio.Event()
        self.cancelling = False
        self.finished = []
        self.delivered_samples = []

    async def capture_frame(self, frame):
        sample = int(frame.data[0])
        if sample == self.cutoff_sample and not self.cutoff.is_set():
            self.cutoff.set()
            try:
                await asyncio.Future()
            except asyncio.CancelledError:
                self.cancelling = True
                raise
        self.delivered_samples.append(sample)
        await super().capture_frame(frame)

    def flush(self):
        io.AudioOutput.flush(self)
        done, self.pending = self.pending, 0.0
        self.played += done
        self.finished.append(self.cancelling)
        self.on_playback_finished(
            playback_position=done,
            interrupted=self.cancelling,
            synchronized_transcript=self.advanced_text if self.cancelling else None)


class Captions(io.TextOutput):
    def __init__(self):
        super().__init__(label='captions', next_in_chain=None)
        self.text = ''

    async def capture_text(self, text):
        self.text += text

    def flush(self):
        pass


@pytest.mark.parametrize('disconnect_before_end', [False, True], ids=['silent', 'dropped'])
def test_microphone_audio_becomes_a_spoken_captioned_recorded_reply(tmp_path, monkeypatch, disconnect_before_end):
    async def run():
        mic, speaker, captions = Microphone(), Speaker(), Captions()
        listener, model = Listener(), Model()
        clips, clip_played, shutdown = [], asyncio.Event(), asyncio.Event()
        opening_heard, reply_heard, last_words = asyncio.Event(), asyncio.Event(), asyncio.Event()
        handles = []

        class RoomVoice(AgentSession):
            def __init__(self, **providers):
                super().__init__(stt=providers['stt'], tts=providers['tts'], vad=None,
                                 turn_handling=dict(turn_detection='stt', endpointing=dict(min_delay=2)))

            async def start(self, agent, *, room, **options):
                self.input.audio, self.output.audio, self.output.transcription = mic, speaker, captions
                self.on('speech_created', lambda event: handles.append(event.speech_handle))

                @self.on('user_state_changed')
                def finished_speaking(event):
                    if event.old_state == 'speaking' and len(listener.boundaries) == 3:
                        last_words.set()

                @self.on('conversation_item_added')
                def listened(event):
                    text = getattr(event.item, 'text_content', None) or ''
                    if text.endswith('Describe your project.'):
                        opening_heard.set()
                    elif text == 'What did you implement yourself?':
                        reply_heard.set()
                await super().start(agent)

            @property
            def room_io(self):
                return SimpleNamespace(set_participant=lambda identity: None)

        candidate = SimpleNamespace(identity='cand-example')
        class Room(rtc.EventEmitter):
            remote_participants = {candidate.identity: candidate}

        class Player:
            async def start(self, **options):
                pass

            async def aclose(self):
                pass

            def play(self, config):
                clips.append(Path(config.source))
                if clips[-1].parent.name == 'backchannel':
                    mic.send_echo(config)
                    mic.send_speech(-1500)
                    clip_played.set()

        async def connect():
            pass

        requests = []
        async def endpoint(reader, writer):
            try:
                headers = (await reader.readuntil(b'\r\n\r\n')).decode().splitlines()
                fields = dict(line.split(': ', 1) for line in headers[1:] if line)
                body = json.loads(await reader.readexactly(int(fields['Content-Length'])))
                requests.append((fields['Authorization'], body))
                writer.write(b'HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                await writer.drain()
            finally:
                writer.close()
                await writer.wait_closed()

        monkeypatch.setenv('BACKUP_DIR', str(tmp_path))
        monkeypatch.setenv('BACKCHANNEL_PROBABILITY', '1')
        monkeypatch.setattr(entrypoint, 'AgentSession', RoomVoice)
        monkeypatch.setattr(entrypoint, 'BackgroundAudioPlayer', Player)
        monkeypatch.setattr(entrypoint.profile, 'build', lambda _: SimpleNamespace(
            stt=listener, tts=Voice(), llm=model, config=PRICES, summariser=Summariser()))
        server = await asyncio.start_server(endpoint, '127.0.0.1', 0)
        port = server.sockets[0].getsockname()[1]
        data = dispatch()
        data['endPushUrl'] = f'http://127.0.0.1:{port}/api/internal/interviews/{data["sessionId"]}/end'
        data['endAt'] = (clock.utcnow() + timedelta(seconds=4)).isoformat()
        data['closingMinutes'] = 1
        saved = Session(data, tmp_path, Summariser())
        saved.usage.append(dict(role='tts', provider='mock-tts', units=10, usd=10))
        saved.disconnect()
        saved.rejoin()
        await saved.drain()
        callbacks = []
        ctx = SimpleNamespace(job=SimpleNamespace(metadata=json.dumps(data)),
                              proc=SimpleNamespace(userdata={'vad': None}), room=Room(), connect=connect,
                              shutdown=lambda reason: shutdown.set(), add_shutdown_callback=callbacks.append)
        try:
            await entrypoint.entrypoint(ctx)
            await asyncio.wait_for(opening_heard.wait(), 2)
            await asyncio.wait_for(handles[-1].wait_for_playout(), 1)
            mic.send_speech(1000)
            await asyncio.wait_for(clip_played.wait(), 2)
            await asyncio.wait_for(reply_heard.wait(), 3)
            await asyncio.wait_for(handles[-1].wait_for_playout(), 1)
            if disconnect_before_end:
                mic.send_speech(-2000)
                await asyncio.wait_for(last_words.wait(), 1)
            ctx.room.emit('participant_disconnected', candidate)
            if not disconnect_before_end:
                ctx.room.emit('participant_connected', candidate)
            assert requests == []
            await asyncio.wait_for(shutdown.wait(), 6)
        finally:
            for callback in callbacks:
                await callback()
            server.close()
            await server.wait_closed()
        assert len(requests) == 1 and requests[0][0] == 'Bearer ' + data['agentToken']
        payload = requests[0][1]
        assert payload['endStatus'] == ('Dropped' if disconnect_before_end else 'Completed')
        assert payload['endedAt'] == data['endAt']
        assert [e['type'] for e in payload['events']] == [
            'disconnect', 'rejoin', 'disconnect', *([] if disconnect_before_end else ['rejoin'])]
        opening = 'Hello Test, I am the AI interviewer for the Engineer role. Describe your project.'
        lines = payload['transcript']
        answer = f'{ANSWER} {CONTINUATION}'
        assert [(line['speaker'], line['kind'], line['text'], line['interrupted']) for line in lines] == [
            ('ai', 'question', opening, False),
            ('candidate', 'answer', answer, False),
            ('ai', 'closing', 'What did you implement yourself?', False),
            *([('candidate', 'answer', LAST_WORDS, False)] if disconnect_before_end
              else [('ai', 'followup', 'Welcome back. What did you implement yourself?', False)]),
        ]
        spoken_text = ''.join(line['text'] for line in lines if line['speaker'] == 'ai')
        assert datetime.fromisoformat(lines[1]['startAt']).timestamp() == round(listener.boundaries[0][0], 6)
        assert datetime.fromisoformat(lines[1]['endAt']).timestamp() == round(listener.boundaries[1][1], 6)
        if disconnect_before_end:
            assert datetime.fromisoformat(lines[-1]['endAt']).timestamp() == round(listener.boundaries[2][1], 6)
        assert [call[0] for call in model.calls] == ['talker']
        assert answer in model.calls[0][1][1]['content']
        assert captions.text.replace(' ', '') == spoken_text.replace(' ', '')
        assert speaker.played > 0 and {p.parent.name for p in clips} == {'ack', 'backchannel'}
        spoken, = [u for u in payload['usage'] if u['role'] == 'tts']
        assert spoken['provider'] == 'mock-tts' and spoken['usd'] == spoken['units'] > 0
        assert 7 <= spoken['units'] - len(spoken_text) <= 10
        assert list(tmp_path.iterdir()) == []
    asyncio.run(run())


def test_a_cut_off_reply_keeps_only_the_completed_sentence_before_a_numeric_cutoff():
    async def run():
        first = 'The earlier answer is complete.'
        current = ' The system handled 2,000 requests in 2024.'
        from livekit.agents.tokenize.blingfire import SentenceTokenizer

        class TaggedSpeech(tts.ChunkedStream):
            async def _run(self, output):
                output.initialize(request_id='tagged', sample_rate=16000, num_channels=1,
                                  mime_type='audio/pcm')
                sentences = SentenceTokenizer(min_sentence_len=1, retain_format=True).tokenize(self.input_text)
                for sentence in sentences:
                    sample = 2000 if '2,000' in sentence else 1000
                    output.push(sample.to_bytes(2, 'little', signed=True) * 1600)
                    output.flush()

        class TaggedVoice(Voice):
            def synthesize(self, text, *, conn_options=DEFAULT_API_CONNECT_OPTIONS):
                return TaggedSpeech(tts=self, input_text=text, conn_options=conn_options)

        captions = Captions()
        speaker = InterruptingSpeaker(2000, first + current)
        voice = AgentSession(stt=Listener(), tts=TaggedVoice(), vad=None,
                             turn_handling=dict(turn_detection='stt'))
        voice.output.audio, voice.output.transcription = speaker, captions
        handles = []
        voice.on('speech_created', lambda event: handles.append(event.speech_handle))
        try:
            await voice.start(Agent(instructions=''))
            audio = entrypoint.RoomAudio(voice, None)
            speaking = asyncio.create_task(audio.speak(first + current))
            await asyncio.wait_for(speaker.cutoff.wait(), 2)
            await voice.interrupt(force=True)
            heard = await asyncio.wait_for(speaking, 2)

            assert heard.text == first
            assert heard.interrupted
            assert 1000 in speaker.delivered_samples
            assert 2000 not in speaker.delivered_samples
            assert speaker.finished[-1]
            item = next(i for i in handles[0].chat_items if i.type == 'message')
            assert heard.start_at.timestamp() == pytest.approx(item.metrics['started_speaking_at'], rel=0, abs=1e-5)
            assert heard.end_at.timestamp() == pytest.approx(item.metrics['stopped_speaking_at'], rel=0, abs=1e-5)
        finally:
            await voice.aclose()
    asyncio.run(run())


def test_failed_synthesis_does_not_return_the_unspoken_question_as_heard():
    class FailedSpeech(tts.ChunkedStream):
        async def _run(self, output):
            raise OSError('mock speech provider failed before audio')

    class FailingVoice(Voice):
        def synthesize(self, text, *, conn_options=DEFAULT_API_CONNECT_OPTIONS):
            return FailedSpeech(tts=self, input_text=text, conn_options=conn_options)

    async def run():
        speaker, captions = Speaker(), Captions()
        voice = AgentSession(stt=Listener(), tts=FailingVoice(), vad=None,
                             turn_handling=dict(turn_detection='stt'))
        voice.output.audio, voice.output.transcription = speaker, captions
        try:
            await voice.start(Agent(instructions=''))
            heard = await entrypoint.RoomAudio(voice, None).speak('This question never reached the speaker.')
            assert heard.text == ''
            assert speaker.played == 0
        finally:
            await voice.aclose()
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
