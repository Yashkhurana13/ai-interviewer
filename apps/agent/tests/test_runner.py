"""HTTP lifecycle proof for draining due jobs and backing off on idle/errors.

Extend the existing transport/handler case: its old one-job scenario could not
catch waits between due jobs. The old 60-second hosting budget is replaced by
a 10-second idle/error wait. Only the event clock is replaced; the real client,
poller and checked-in handlers run against a local HTTP endpoint.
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
    events = []
    claims = 0
    handled = 0

    def advance_clock(timeout):
        events.append(('wait', timeout))
        return stop.is_set()

    monkeypatch.setattr(stop, 'wait', advance_clock)

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            nonlocal claims, handled
            requests.append((self.path, self.headers['Authorization']))
            events.append(self.path.rsplit('/', 1)[-1])
            self.rfile.read(int(self.headers['Content-Length']))
            if self.path.endswith('/claim'):
                claims += 1
                if claims == 1:
                    self.send_error(503)
                    return
                if claims == 4:
                    body = {'data': None}
                else:
                    body = {'data': {'id': f'job-{claims}', 'claimToken': 'claim', 'type': kind}}
            else:
                handled += 1
                body = {'data': None}
                if handled == 3:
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
        assert events == [
            'claim', ('wait', 10),
            'claim', action, 'claim', action,
            'claim', ('wait', 10),
            'claim', action,
        ]
        assert handled == 3
        assert capsys.readouterr().out == 'Job request failed; polling will retry.\n'
        assert all(auth == 'Bearer ' + 'w' * 32 for _, auth in requests)
    finally:
        timer.cancel()
        timer.join(timeout=5)
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()
        assert not timer.is_alive()
