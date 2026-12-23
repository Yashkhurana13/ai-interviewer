"""New; closest none: public session lifecycle owns time/cursor/cross contracts.
Credible failures: model overruns, lost rejoin time, reserve order and leaked AI text.
Use production session methods and monkeypatch wall time; no production test seam.
"""
import asyncio
import copy
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from interviewer import clock
from interviewer.contracts import validate
from interviewer.session import Session
from interviewer.providers.mocks import Summariser

ROOT = Path(__file__).resolve().parents[3]


def dispatch():
    return json.loads((ROOT / 'contracts/fixtures/dispatch.json').read_text())


def test_controller_owns_topics_time_cross_reserve_and_closing(tmp_path, monkeypatch):
    async def call():
        data = dispatch()
        validate('dispatch', data)
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(data, tmp_path, Summariser())
        assert session.gate() == 'topic'
        assert session.plan.current['id'] == 't1'
        assert [session.cross('CROSS') for _ in range(4)] == [True, True, True, False]
        assert not session.cross('NO_IDEA')
        session.end_topic()
        assert session.plan.current['id'] == 't2'
        now += timedelta(seconds=60)
        assert session.gate() == 'nudge'
        now += timedelta(seconds=31)
        assert session.gate() == 'next_topic'
        assert session.plan.results[1]['status'] == 'partial'
        assert any(e['type'] == 'forced_topic_end' for e in session.events)
        session.end_topic()
        assert [r['status'] for r in session.plan.results] == ['done', 'partial', 'done']
        assert session.gate() == 'extra_time'
        assert session.reserve_question() == 'What is a process?'
        assert session.reserve_question() == 'Describe helping a teammate.'
        now = datetime.fromisoformat(data['endAt']) - timedelta(seconds=300)
        assert session.gate() == 'closing'
        assert session.reserve_question() is None
        now = datetime.fromisoformat(data['endAt'])
        assert session.gate() == 'ended'
        assert session.end_status == 'Completed'
        await session.drain()
    asyncio.run(call())


def test_short_call_skips_optional_and_rejoin_never_extends_clock(tmp_path, monkeypatch):
    async def call():
        data = dispatch()
        now = datetime.fromisoformat(data['endAt']) - timedelta(seconds=330)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(data, tmp_path, Summariser())
        session.end_topic()
        assert session.plan.current['id'] == 't3'
        assert session.plan.results[1]['status'] == 'skipped'
        session.disconnect()
        assert session.gate() == 'paused'
        now += timedelta(seconds=10)
        session.rejoin()
        assert session.clock.end_at.isoformat() == data['endAt']
        session.disconnect()
        now = session.clock.end_at
        assert session.gate() == 'ended'
        assert session.end_status == 'Dropped'
        await session.drain()
    asyncio.run(call())


def test_started_optional_topic_keeps_its_budget_after_turns_and_restore(tmp_path, monkeypatch):
    """New; closest test_short_call_skips_optional_and_rejoin_never_extends_clock.
    That test skips an unstarted topic; it cannot catch a gate skipping an answer
    already in progress. Exercise real session turns and backup recovery, with
    no new production seam, and preserve the topic's evidence and end event.
    """
    async def call():
        data = dispatch()
        now = datetime.fromisoformat(data['endAt']) - timedelta(seconds=425)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(data, tmp_path, Summariser())
        try:
            session.end_topic()
            assert session.plan.current['id'] == 't2'
            answer_start = now
            now += timedelta(seconds=6)
            session.record('candidate', 'I built a scheduling service.', answer_start, now)
            assert session.gate() == 'topic'
            assert session.plan.current['id'] == 't2'
            await session.drain()
            session = Session(data, tmp_path, Summariser())
            assert session.gate() == 'topic'
            assert session.plan.current['id'] == 't2'
            now += timedelta(seconds=54)
            assert session.gate() == 'nudge'
            assert session.plan.current['id'] == 't2'
            session.end_topic()
            assert session.plan.current['id'] == 't3'
            await session.drain()
            topic = next(t for t in session.plan.results if t['id'] == 't2')
            assert topic['status'] == 'done'
            assert topic['summary']['covered'] == ['I built a scheduling service.']
            assert session.memory.transcript[0]['topicId'] == 't2'
            assert [e['type'] for e in session.events].count('topic_end') == 2
        finally:
            await session.drain()
    asyncio.run(call())


def test_short_call_skips_initial_optional_topics_before_recording(tmp_path, monkeypatch):
    """New; closest test_short_call_skips_optional_and_rejoin_never_extends_clock.
    That test starts with a required topic. Check that fresh admission skips
    unaffordable optional topics before any answer can be assigned to them;
    delaying selection until the first turn would mislabel that answer.
    No production seam is needed.
    """
    data = dispatch()
    data['plan']['topics'][0]['mustCover'] = False
    now = datetime.fromisoformat(data['endAt']) - timedelta(seconds=419)
    monkeypatch.setattr(clock, 'utcnow', lambda: now)
    session = Session(data, tmp_path, Summariser())
    assert session.plan.current['id'] == 't3'
    assert [t['status'] for t in session.plan.results] == ['skipped', 'skipped']
    assert session.gate() == 'topic'


@pytest.mark.parametrize('mutation', [
    lambda d: d.update(agentToken='short'),
    lambda d: d.update(endAt='tomorrow'),
    lambda d: d['plan']['topics'][0].update(budgetSeconds=-1),
    lambda d: d.update(untrusted=True),
])
def test_dispatch_rejects_invalid_input(mutation):
    data = copy.deepcopy(dispatch())
    mutation(data)
    with pytest.raises(ValueError):
        validate('dispatch', data)


def test_terminal_topic_results_distinguish_unvisited_topics(tmp_path, monkeypatch):
    async def call():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(dispatch(), tmp_path, Summariser())
        session.record('candidate', 'partial answer', now, now)
        now += timedelta(seconds=20)
        session.end_interview('abuse')
        assert session.end_status == 'Stopped'
        assert [t['status'] for t in session.plan.results] == ['partial', 'skipped', 'skipped']
        await session.drain()
    asyncio.run(call())


def test_same_timestamp_stop_keeps_current_topic_partial(tmp_path, monkeypatch):
    async def call():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(dispatch(), tmp_path, Summariser())
        session.end_topic()
        session.record('candidate', 'answer', now, now)
        session.end_interview('candidate_ended')
        assert [t['status'] for t in session.plan.results] == ['done', 'partial', 'skipped']
        await session.drain()
    asyncio.run(call())


def test_working_context_exposes_current_topic_and_clock_status_last(tmp_path, monkeypatch):
    async def call():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(dispatch(), tmp_path, Summariser())
        before = session.memory.prefix
        session.end_topic()
        context = session.context()
        assert 't2' in context
        assert 'Describe your project.' in context
        assert context.splitlines()[-1] == 'topic=t2; remainingSeconds=900; crossRemaining=3; extraTime=False; paused=False'
        assert context.startswith(before)
        await session.drain()
    asyncio.run(call())
