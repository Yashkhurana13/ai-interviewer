"""New; closest none: evidence survives compaction/crashes and leaves disk on deletion.
Credible failures: lost raw exchanges, prefix churn, late writes resurrect deleted data,
failed end pushes erase evidence or send tokens to redirects. Real disk and HTTP boundary;
mock only the summary provider. The existing runner test does not reach session evidence.
Extend the purge case through run_once: a handler signature mismatch previously
left old files untouched. The fake supplies only the remote job claim and receipt
acknowledgement; the real runner and filesystem own execution and deletion.
"""
import asyncio
import json
import os
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from interviewer import clock
from interviewer.contracts import validate
from interviewer.session import Session
from interviewer.providers.mocks import Summariser
from jobs.runner import run_once
from test_controller import dispatch, ROOT


def test_memory_summary_backup_restore_and_cleanup(tmp_path, monkeypatch):
    async def call():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(dispatch(), tmp_path, Summariser())
        prefix = session.memory.prefix
        for n in range(5):
            session.record('candidate', f'answer {n}', now, now)
            session.record('ai', f'heard {n}', now, now, interrupted=n == 4)
        session.end_topic()
        await session.drain()
        assert session.memory.prefix == prefix
        assert len(session.memory.transcript) == 10
        assert [x['text'] for x in session.memory.current_lines] == [
            'answer 2', 'heard 2', 'answer 3', 'heard 3', 'answer 4', 'heard 4']
        assert session.memory.summaries[0]['topicId'] == 't1'
        restored = Session(dispatch(), tmp_path, Summariser())
        assert restored.memory.transcript == session.memory.transcript
        assert restored.memory.context('status').endswith('status')
        assert restored.plan.current['id'] == 't2'
        if os.name != 'nt':
            assert restored.backup.path.stat().st_mode & 0o777 == 0o600
            assert tmp_path.stat().st_mode & 0o777 == 0o700
        restored.record('candidate', 'delete now', now, now)
        await restored.room_deleted()
        assert list(tmp_path.iterdir()) == []
        with pytest.raises(ValueError):
            restored.record('candidate', 'too late', now, now)
        cancelled = Session(dispatch(), tmp_path, Summariser())
        cancelled.record('candidate', 'cancel', now, now)
        await cancelled.cancel()
        assert list(tmp_path.iterdir()) == []
    asyncio.run(call())


@pytest.mark.parametrize('response', [200, 403, 'retry'])
def test_end_push_matches_contract_and_deletes_only_after_acceptance(tmp_path, monkeypatch, response):
    requests = []
    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append((self.path, self.headers['Authorization'], json.loads(
                self.rfile.read(int(self.headers['Content-Length'])))))
            self.send_response((503 if len(requests) == 1 else 200) if response == 'retry' else response)
            self.end_headers()
        def log_message(self, *_):
            pass
    server = ThreadingHTTPServer(('127.0.0.1', 0), Endpoint)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    async def call():
        data = dispatch()
        data['endPushUrl'] = f'http://127.0.0.1:{server.server_port}/api/internal/interviews/{data["sessionId"]}/end'
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        session = Session(data, tmp_path, Summariser())
        session.record('ai', 'Only what was heard', now, now, interrupted=True)
        with pytest.raises(ValueError):
            session.end_interview('time_up')
        session.end_interview('candidate_ended')
        accepted = await session.push_end()
        assert accepted == (response != 403)
        assert bool(list(tmp_path.iterdir())) == (response == 403)
        assert requests[0][0].endswith('/end')
        assert requests[0][1] == 'Bearer ' + data['agentToken']
        body = requests[0][2]
        validate('end-push', body)
        validate('end-push', json.loads((ROOT / 'contracts/fixtures/end-push.json').read_text()))
        assert body['endStatus'] == 'Left'
        assert body['transcript'][0]['text'] == 'Only what was heard'
        assert body['transcript'][0]['interrupted']
        assert not session.recording_allowed
        if accepted:
            assert await session.push_end()
            assert len(requests) == (2 if response == 'retry' else 1)
    try:
        asyncio.run(call())
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)
        assert not thread.is_alive()


def test_runner_purges_only_expired_backups(tmp_path, monkeypatch):
    monkeypatch.setenv("BACKUP_DIR", str(tmp_path))
    old = tmp_path / 'old.json'
    old.write_text('{}')
    stale_temp = tmp_path / 'old.json.tmp'
    stale_temp.write_text('{}')
    recent = tmp_path / 'recent.json'
    recent.write_text('{}')
    cutoff = (datetime.now(timezone.utc) - timedelta(days=2, seconds=1)).timestamp()
    for path in (old, stale_temp):
        os.utime(path, (cutoff, cutoff))
    requests = []
    class Client:
        def post(self, action, body):
            requests.append((action, body))
            if action == 'claim':
                return {'id': 'cleanup', 'claimToken': 'lease', 'type': 'backup_purge'}
    run_once(Client())
    assert requests == [('claim', {}), ('backup_purge', {'id': 'cleanup', 'claimToken': 'lease'})]
    assert sorted(p.name for p in tmp_path.iterdir()) == ['recent.json']


def test_background_summary_keeps_new_topic_lines_and_delete_waits_for_writes(tmp_path, monkeypatch):
    async def call():
        now = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
        monkeypatch.setattr(clock, 'utcnow', lambda: now)
        entered, release = asyncio.Event(), asyncio.Event()
        class DelayedSummary:
            async def summarise(self, lines):
                entered.set()
                await release.wait()
                return {'covered': ['project'], 'claims': [], 'weakAnswers': [], 'openThreads': []}
        session = Session(dispatch(), tmp_path, DelayedSummary())
        session.record('candidate', 'old topic', now, now)
        session.end_topic()
        await asyncio.wait_for(entered.wait(), 1)
        session.record('candidate', 'new topic', now, now)
        assert session.memory.current_lines[-1]['topicId'] == 't2'
        deleting = asyncio.create_task(session.room_deleted())
        release.set()
        await asyncio.wait_for(deleting, 2)
        assert list(tmp_path.iterdir()) == []
        assert session.memory.current_lines[-1]['text'] == 'new topic'
    asyncio.run(call())
