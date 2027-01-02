"""STORY: listen-and-respond.
Protect answer routing and recovery at the spoken-turn boundary. Existing
short-answer and timeout tests expect the old contracts; extend their shared
fixtures here. A skipped short-answer judge or missing retry fails these cases.
No production test seam is needed; only provider and audio edges are replaced.
"""
import asyncio
import pytest
from interviewer import clock
from interviewer.turn import Turn
from test_turn import setup, Model, Audio, ANSWER


@pytest.mark.parametrize('answer', ["I don't know", 'can you ask simple questions', 'That project is confidential'])
def test_short_answers_reach_the_judge(tmp_path, monkeypatch, answer):
    async def run():
        session = setup(tmp_path, monkeypatch)
        model, audio = Model('NO'), Audio()
        try:
            await Turn(session, model, audio).answer(answer, clock.utcnow(), clock.utcnow())
            assert model.calls[0][0] == 'judge'
            assert not audio.clips
        finally:
            await session.drain()
    asyncio.run(run())


def test_failed_talker_retries_then_uses_the_plan(tmp_path, monkeypatch, caplog):
    async def run():
        session = setup(tmp_path, monkeypatch)
        model, audio = Model('NO', fail='talker'), Audio()
        try:
            await Turn(session, model, audio).answer('private candidate text', clock.utcnow(), clock.utcnow())
            assert [c[0] for c in model.calls].count('talker') == 2
            assert audio.spoken and 'say that once more' not in audio.spoken[-1]
            assert any(getattr(r, 'role', None) == 'talker' and getattr(r, 'failureReason', None) for r in caplog.records)
            assert 'private candidate text' not in caplog.text
        finally:
            await session.drain()
    asyncio.run(run())


def test_final_at_nine_tenths_joins_the_same_spoken_answer(tmp_path, monkeypatch):
    """New; closest test_voice microphone journey: it returns every final immediately.
    Protect the transport's late-final window through the real AgentSession.
    Only speech providers and room devices are fake; no production seam.
    """
    from livekit.agents import AgentSession, stt
    from livekit.agents.types import DEFAULT_API_CONNECT_OPTIONS
    from interviewer import entrypoint
    from test_voice import Listener, Microphone, Speaker, Captions, Voice, PRICES

    async def run():
        delivered = asyncio.Event()
        class DelayedStream(stt.RecognizeStream):
            async def _run(self):
                async for frame in self._input_ch:
                    if delivered.is_set():
                        continue
                    delivered.set()
                    kinds = stt.SpeechEventType
                    self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.START_OF_SPEECH))
                    def final(text):
                        self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.FINAL_TRANSCRIPT,
                            alternatives=[stt.SpeechData(language='en', text=text)]))
                    final('I built the cache.')
                    self._event_ch.send_nowait(stt.SpeechEvent(type=kinds.END_OF_SPEECH))
                    timer = asyncio.get_running_loop().call_later(.9, final, 'It handled writes too.')
                    try:
                        await asyncio.Event().wait()
                    finally:
                        timer.cancel()
        class DelayedListener(Listener):
            def stream(self, *, language=None, conn_options=DEFAULT_API_CONNECT_OPTIONS):
                return DelayedStream(stt=self, conn_options=conn_options)
        session = setup(tmp_path, monkeypatch)
        model, mic = Model('NO'), Microphone()
        voice = AgentSession(stt=DelayedListener(), tts=Voice(), vad=None,
            turn_handling=dict(turn_detection='stt', endpointing=dict(min_delay=entrypoint.ENDPOINT_SECONDS)))
        voice.input.audio, voice.output.audio, voice.output.transcription = mic, Speaker(), Captions()
        # The pre-removal transport also accepted a clip sink. Keep the regression
        # runnable there so its failure proves timing, rather than a removed API.
        import inspect
        legacy = {'play': lambda _: None} if 'play' in inspect.signature(entrypoint.wire).parameters else {}
        agent = entrypoint.wire(voice, session, model, prices=PRICES, **legacy)
        replied = asyncio.Event()
        voice.on('conversation_item_added', lambda e: replied.set() if getattr(e.item, 'role', None) == 'assistant' else None)
        try:
            await voice.start(agent)
            started = asyncio.get_running_loop().time()
            mic.send_speech(1000)
            await asyncio.wait_for(replied.wait(), 4)
            assert asyncio.get_running_loop().time() - started >= 1
            answers = [l['text'] for l in session.memory.transcript if l['speaker'] == 'candidate']
            assert answers == ['I built the cache. It handled writes too.']
        finally:
            await voice.aclose()
            await asyncio.gather(*agent.tasks, return_exceptions=True)
            await session.drain()
    asyncio.run(run())


def test_talker_recovers_without_repeating_candidate_answer(tmp_path, monkeypatch):
    """New; closest failed_talker: that case proves exhaustion, not recovery.
    Provider succeeds only after one transport failure. Audio must receive it.
    """
    async def run():
        session = setup(tmp_path, monkeypatch)
        class Recovering(Model):
            async def complete(self, role, messages, **kwargs):
                result = await super().complete(role, messages, **kwargs)
                if role == 'talker' and sum(c[0] == role for c in self.calls) == 1:
                    raise OSError('provider failure')
                return result
        model, audio = Recovering('NO'), Audio()
        try:
            await Turn(session, model, audio).answer('okay', clock.utcnow(), clock.utcnow())
            assert audio.spoken == ['What did you implement yourself?']
            assert sum(c[0] == 'talker' for c in model.calls) == 2
        finally:
            await session.drain()
    asyncio.run(run())


def test_overlong_cross_question_uses_talker_instead(tmp_path, monkeypatch):
    """New; closest cross-budget test: it never returns an overlong frontier reply.
    Prevent a 21-word cross question from reaching the speaker. No new seam.
    """
    async def run():
        from dataclasses import replace
        session = setup(tmp_path, monkeypatch)
        class Wordy(Model):
            async def complete(self, role, messages, **kwargs):
                result = await super().complete(role, messages, **kwargs)
                return replace(result, text=' '.join(['word'] * 21) + '?') if role == 'frontier' else result
        model, audio = Wordy(), Audio()
        try:
            await Turn(session, model, audio).answer(ANSWER, clock.utcnow(), clock.utcnow())
            assert audio.spoken == ['What did you implement yourself?']
        finally:
            await session.drain()
    asyncio.run(run())
