"""A room prepared before the booked start: the interviewer waits in it and starts with the candidate.
New; closest test_lifecycle.py drops and restarts a call that began when the worker did.
Credible regressions: the minutes of waiting use up the first topic and are reported as interview
time, the interviewer talks or listens to an empty room, a missed interview sends a transcript or
leaves the candidate's plan on this disk, and a dispatch whose end is before its start is accepted.
The whole worker entry point runs; only the providers, the room and the web endpoint are replaced.
"""
import asyncio
from datetime import datetime, timedelta

import pytest

from interviewer import clock
from interviewer.contracts import validate
from interviewer.session import Session
from interviewer.providers.mocks import Summariser
from test_controller import dispatch
from test_lifecycle import CANDIDATE, OPENING, Call


def test_a_prepared_room_waits_in_silence_and_the_call_starts_with_the_candidate(tmp_path, monkeypatch):
    async def run():
        async with Call(tmp_path, monkeypatch, seconds=7, present=False) as call:
            call.microphone.send_speech(1000)
            await asyncio.sleep(3)
            assert ''.join(call.spoken) == '' and call.requests == []
            assert not call.voice.input.audio_enabled and call.listener.boundaries == []  # nothing listens to an empty room
            joined = clock.utcnow()
            call.room.emit('participant_connected', CANDIDATE)
            await call.heard(OPENING)
            assert call.voice.input.audio_enabled
            await asyncio.wait_for(call.ended.wait(), 7)
        payload, = call.requests
        assert datetime.fromisoformat(payload['startedAt']) >= joined       # not when the room was prepared
        assert payload['endedAt'] == call.data['endAt']                     # and the booked end stays
        assert call.lines() == [('ai', 'question', OPENING)]
    asyncio.run(run())


def test_waiting_does_not_use_up_the_first_topic(tmp_path, monkeypatch):
    now = datetime.fromisoformat(dispatch()['startAt']) - timedelta(minutes=5)
    monkeypatch.setattr(clock, 'utcnow', lambda: now)

    async def run():
        nonlocal now
        session = Session(dispatch(), tmp_path, Summariser())
        now += timedelta(minutes=5)
        session.begin()
        assert session.gate() == 'topic' and session.plan.current['id'] == 't1'
        session.record('ai', 'Describe your project.', now, now)
        now += timedelta(seconds=30)
        started = session.started_at
        session.begin()                                                     # a rejoin starts nothing again
        assert session.started_at == started
        await session.drain()
    asyncio.run(run())


def test_nobody_came(tmp_path, monkeypatch):
    async def run():
        async with Call(tmp_path, monkeypatch, seconds=2, present=False) as call:
            await asyncio.wait_for(call.ended.wait(), 5)
        assert call.requests == [] and ''.join(call.spoken) == ''
        assert list(tmp_path.iterdir()) == []
    asyncio.run(run())


def test_a_dispatch_that_ends_before_it_starts_is_refused():
    data = dispatch()
    end = datetime.fromisoformat(data['endAt'])
    for start in (end, end + timedelta(minutes=1)):
        data['startAt'] = start.isoformat()
        with pytest.raises(ValueError):
            validate('dispatch', data)
