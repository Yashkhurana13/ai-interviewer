"""Call lifecycle proof: drop and rejoin, restart, the room's buttons, Stop and the booked end.
New; closest test_voice.py proves one answered question and the end push at the deadline.
Credible regressions: a returning candidate met with silence or a second opening, a restarted
worker starting the interview again, a late joiner getting extra time, Repeat or A moment doing
nothing, a pressed Stop leaving the worker busy until the booked end, and a deleted interview's
words staying on the worker's disk.
The whole worker entry point runs; only the providers, the room and the web endpoint are replaced.
"""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from livekit import rtc
from livekit.agents import AgentSession

from interviewer import clock, entrypoint
from interviewer.providers.mocks import Summariser
from interviewer.session import Session
from test_controller import dispatch
from test_turn import Model
from test_voice import PRICES, Captions, Listener, Microphone, Speaker, Voice

OPENING = 'Hello Test, I am the AI interviewer for the Engineer role. Describe your project.'
CANDIDATE = SimpleNamespace(identity='cand-example')


class Call:
    """One dispatched interview with a stand-in room and a web endpoint that answers `status`."""

    def __init__(self, tmp_path, monkeypatch, *, seconds=5, status=200, present=True, before=None):
        self.tmp_path, self.status, self.requests, self.callbacks = tmp_path, status, [], []
        self.ended, self.spoken = asyncio.Event(), []
        call = self

        class RoomVoice(AgentSession):
            def __init__(self, **providers):
                super().__init__(stt=providers['stt'], tts=providers['tts'], vad=None,
                                 turn_handling=dict(turn_detection='stt', endpointing=dict(min_delay=2)))

            async def start(self, agent, *, room, **options):
                call.voice, call.microphone, call.listener = self, Microphone(), self.stt
                self.input.audio, self.output.audio, self.output.transcription = call.microphone, Speaker(), Captions()
                self.on('conversation_item_added', lambda event: call.spoken.append(getattr(event.item, 'text_content', None) or ''))
                await super().start(agent)

            room_io = SimpleNamespace(set_participant=lambda identity: None)

        class Room(rtc.EventEmitter):
            remote_participants = {CANDIDATE.identity: CANDIDATE} if present else {}

        class Player:
            async def start(self, **options): pass
            async def aclose(self): pass
            def play(self, config): pass

        monkeypatch.setenv('BACKUP_DIR', str(tmp_path))
        monkeypatch.setenv('BACKCHANNEL_ENABLED', 'false')
        monkeypatch.setattr(entrypoint, 'AgentSession', RoomVoice)
        monkeypatch.setattr(entrypoint, 'BackgroundAudioPlayer', Player)
        monkeypatch.setattr(entrypoint.profile, 'build', lambda _: SimpleNamespace(
            stt=Listener(), tts=Voice(), llm=Model(), config=PRICES, summariser=Summariser()))
        self.data, self.room, self.before = dispatch(), Room(), before
        self.data['endAt'] = (clock.utcnow() + timedelta(seconds=seconds)).isoformat()
        self.data['closingMinutes'] = 1

    async def _endpoint(self, reader, writer):
        headers = (await reader.readuntil(b'\r\n\r\n')).decode().splitlines()
        fields = dict(line.split(': ', 1) for line in headers[1:] if line)
        self.requests.append(json.loads(await reader.readexactly(int(fields['Content-Length']))))
        writer.write(f'HTTP/1.1 {self.status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'.encode())
        await writer.drain()
        writer.close()

    async def __aenter__(self):
        self.server = await asyncio.start_server(self._endpoint, '127.0.0.1', 0)
        port = self.server.sockets[0].getsockname()[1]
        self.data['endPushUrl'] = f'http://127.0.0.1:{port}/api/internal/interviews/{self.data["sessionId"]}/end'
        if self.before:
            await self.before(self.data)

        async def connect(): pass
        await entrypoint.entrypoint(SimpleNamespace(
            job=SimpleNamespace(metadata=json.dumps(self.data)), proc=SimpleNamespace(userdata={'vad': None}),
            room=self.room, connect=connect, shutdown=lambda reason: self.ended.set(),
            add_shutdown_callback=self.callbacks.append))
        return self

    async def __aexit__(self, *error):
        for callback in self.callbacks:
            await callback()
        self.server.close()
        await self.server.wait_closed()

    async def heard(self, text, within=3, times=1):
        for _ in range(int(within / .02)):
            if ''.join(self.spoken).replace(' ', '').count(text.replace(' ', '')) >= times:
                return
            await asyncio.sleep(.02)
        raise AssertionError(f'{text!r} was not spoken; heard {self.spoken}')

    def lines(self):
        return [(line['speaker'], line['kind'], line['text']) for line in self.requests[0]['transcript']]


def test_a_dropped_candidate_is_welcomed_back_and_the_call_still_ends_on_time(tmp_path, monkeypatch):
    async def run():
        async with Call(tmp_path, monkeypatch, seconds=8) as call:
            await call.heard(OPENING)
            call.room.emit('participant_disconnected', CANDIDATE)
            await asyncio.sleep(3.5)
            assert list(tmp_path.iterdir()) != []                       # the worker kept the interview
            call.room.emit('participant_connected', CANDIDATE)
            await call.heard('Welcome back. Describe your project.')
            assert call.requests == []
            rejoined = clock.utcnow()
            await asyncio.wait_for(call.ended.wait(), 9)
            stopped = clock.utcnow()
        payload, = call.requests
        assert (payload['endStatus'], payload['endedReason'], payload['endedAt']) == ('Completed', 'time_up', call.data['endAt'])
        # The call stops at the booked end. A countdown restarted at the rejoin, or paused while the
        # candidate was away, would run seconds past it.
        booked = datetime.fromisoformat(call.data['endAt'])
        assert rejoined + timedelta(seconds=8) - booked >= timedelta(seconds=3.5)
        assert timedelta(0) <= stopped - booked < timedelta(seconds=2.5), stopped - booked
        assert [event['type'] for event in payload['events']] == ['disconnect', 'rejoin']
        assert call.lines() == [('ai', 'question', OPENING), ('ai', 'followup', 'Welcome back. Describe your project.')]
        assert list(tmp_path.iterdir()) == []
    asyncio.run(run())


def test_a_restarted_worker_continues_from_its_backup_and_a_late_join_gets_no_extra_time(tmp_path, monkeypatch):
    async def run():
        async def earlier_process(data):
            saved, now = Session(data, tmp_path, Summariser()), clock.utcnow()
            saved.record('ai', OPENING, now, now, kind='question')
            saved.record('candidate', 'I built a payments service.', now, now)
            await saved.drain()

        async with Call(tmp_path, monkeypatch, seconds=8, present=False, before=earlier_process) as call:
            await asyncio.sleep(4)
            assert ''.join(call.spoken) == ''                             # nobody in the room: nothing is said
            joined = clock.utcnow()
            call.room.emit('participant_connected', CANDIDATE)
            await call.heard(f'{entrypoint.RESTORED} Describe your project.')
            await asyncio.wait_for(call.ended.wait(), 9)
            stopped = clock.utcnow()
        payload, = call.requests
        booked = datetime.fromisoformat(call.data['endAt'])
        assert payload['endedAt'] == call.data['endAt']                 # the booked end, not join time plus the length
        # The call really stops at the booked end. The candidate joined four of the eight seconds in,
        # so a countdown restarted at the join would run about four seconds past it.
        assert joined + timedelta(seconds=8) - booked >= timedelta(seconds=3.5)
        assert timedelta(0) <= stopped - booked < timedelta(seconds=2.5), stopped - booked
        assert call.lines() == [('ai', 'question', OPENING), ('candidate', 'answer', 'I built a payments service.'),
                                ('ai', 'followup', f'{entrypoint.RESTORED} Describe your project.')]
    asyncio.run(run())


@pytest.mark.parametrize('status', [200, 410])
def test_repeat_a_moment_and_stop(tmp_path, monkeypatch, status):
    async def run():
        packet = lambda body, topic='interview.control', sender=CANDIDATE: SimpleNamespace(
            data=body if isinstance(body, bytes) else json.dumps(body).encode(), topic=topic, participant=sender)
        async with Call(tmp_path, monkeypatch, seconds=30, status=status) as call:
            await call.heard(OPENING)
            for ignored in (packet(dict(type='repeat'), topic='chat'), packet(b'not json'), packet(dict(type='end')),
                            packet(dict(type='repeat'), sender=None)):
                call.room.emit('data_received', ignored)
            call.room.emit('data_received', packet(dict(type='moment')))
            await call.heard('Of course. Take your time.')
            call.room.emit('data_received', packet(dict(type='repeat')))
            await call.heard('Describe your project.', times=2)
            started = clock.utcnow()
            call.room.emit('disconnected', rtc.DisconnectReason.ROOM_DELETED)   # the candidate pressed Stop
            await asyncio.wait_for(call.ended.wait(), 5)
        payload, = call.requests                                       # sent once, long before the booked end
        assert (payload['endStatus'], payload['endedReason']) == ('Left', 'candidate_ended')
        assert datetime.fromisoformat(payload['endedAt']) - started < timedelta(seconds=5)
        assert call.lines() == [('ai', 'question', OPENING), ('ai', 'filler', 'Of course. Take your time.'),
                                ('ai', 'followup', 'Describe your project.')]
        # Accepted, or refused because the interview's data was deleted: either way nothing stays on disk.
        assert list(tmp_path.iterdir()) == []
    asyncio.run(run())


def test_repeat_pressed_while_the_interviewer_is_asking_repeats_that_question(tmp_path, monkeypatch):
    async def run():
        async with Call(tmp_path, monkeypatch, seconds=30) as call:
            # Pressed in the same instant the room connects: the opening question is still on its
            # way, and nothing has been asked before it.
            call.room.emit('data_received', SimpleNamespace(data=b'{"type":"repeat"}', topic='interview.control', participant=CANDIDATE))
            await call.heard('Describe your project.', times=2)
            call.room.emit('disconnected', rtc.DisconnectReason.ROOM_DELETED)
            await asyncio.wait_for(call.ended.wait(), 5)
        assert call.lines() == [('ai', 'question', OPENING), ('ai', 'followup', 'Describe your project.')]
    asyncio.run(run())


def test_losing_the_room_for_another_reason_keeps_the_backup(tmp_path, monkeypatch):
    async def run():
        async with Call(tmp_path, monkeypatch, seconds=30) as call:
            await call.heard(OPENING)
            call.room.emit('disconnected', rtc.DisconnectReason.SERVER_SHUTDOWN)
            await asyncio.sleep(.5)
        assert call.requests == [] and list(tmp_path.iterdir()) != []
    asyncio.run(run())
