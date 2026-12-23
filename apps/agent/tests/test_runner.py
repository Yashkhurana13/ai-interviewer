"""The HTTP integration test owns durability; these own poller network lifecycle.
New; closest none. A lost response must not stop polling or leak exception data.
Extend: the same HTTP boundary also proves checked-in plan and retention handlers
reach their matching authenticated endpoints. A missing handler must fail this case.
No production-only test seam: use the real HTTP client against a local server.
Extend the same cases to protect a default wait of at least one minute. A return
to two-second polling exceeds the hosting request budget; the old explicit
interval hid that regression. Replace only the event's clock wait, with no
production hook, so the default cadence needs no real minute-long wait.
"""
import json
import threading

import pytest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from jobs.runner import Client, poll


@pytest.mark.parametrize(('kind', 'action'), [('heartbeat', 'heartbeat'), ('build_plan', 'build_plan'),
                                                        ('retention_sweep', 'retention_sweep'),
                                                        ('close_room', 'close_room'), ('unknown', 'fail')])
def test_polling_recovers_after_transport_failure_and_handles_claim(kind, action, capsys, monkeypatch):
    requests = []
    stop = threading.Event()
    waits = []

    def advance_clock(timeout):
        waits.append(timeout)
        return stop.is_set()

    monkeypatch.setattr(stop, 'wait', advance_clock)

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append((self.path, self.headers['Authorization']))
            self.rfile.read(int(self.headers['Content-Length']))
            if len(requests) == 1:
                self.send_error(503)
                return
            if self.path.endswith('/claim'):
                body = {'data': {'id': 'job', 'claimToken': 'claim', 'type': kind}}
            else:
                body = {'data': None}
                stop.set()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Endpoint)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    timer = threading.Timer(5, stop.set)
    timer.start()
    try:
        poll(Client(f'http://127.0.0.1:{server.server_port}', 'w' * 32), stop)
        assert [path for path, _ in requests] == [
            '/api/internal/jobs/claim', '/api/internal/jobs/claim', f'/api/internal/jobs/{action}']
        assert capsys.readouterr().out == 'Job request failed; polling will retry.\n'
        assert all(auth == 'Bearer ' + 'w' * 32 for _, auth in requests)
        assert waits and min(waits) >= 60
    finally:
        timer.cancel()
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()
