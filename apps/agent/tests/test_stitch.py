"""Contract: the stitch job joins an interview's recording segments into one uploaded file and
reports its length and the silences between connections; when the join fails it uploads nothing
and reports segments_only, so the segments stay the recording.
Regression: a join that drops a segment, loses the gap between two connections, uploads a broken
file, or reports a failed join as stitched.
New; closest test_runner.py proves polling and one-request handlers, not a handler that moves files.
Real ffmpeg and a real local HTTP server for the web service and the private storage links.
"""
import json
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from jobs.handlers import stitch_recording
from jobs.runner import Client


def _segment(path, tone):
    subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10',
                    '-f', 'lavfi', '-i', f'sine=frequency={tone}', '-t', '2', '-pix_fmt', 'yuv420p', str(path)], check=True)
    return path.read_bytes()


def _length(path):
    shown = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                           check=True, capture_output=True, text=True)
    return float(shown.stdout)


@pytest.mark.parametrize(('broken', 'status'), [(False, 'stitched'), (True, 'segments_only')])
def test_stitch_joins_segments_with_gaps_or_keeps_them_when_the_join_fails(broken, status, tmp_path):
    files = {'/files/one.mp4': _segment(tmp_path / 'one.mp4', 440),
             '/files/two.mp4': b'not a video' if broken else _segment(tmp_path / 'two.mp4', 660)}
    posts, uploads = [], []

    class Endpoint(BaseHTTPRequestHandler):
        def _body(self):
            return self.rfile.read(int(self.headers['Content-Length']))

        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(files[self.path])

        def do_PUT(self):
            uploads.append((self.path, self.headers['Content-Type'], self._body()))
            self.send_response(200)
            self.end_headers()

        def do_POST(self):
            posts.append((self.path, self.headers['Authorization'], json.loads(self._body())))
            origin = f'http://127.0.0.1:{self.server.server_port}'
            # Ten seconds between the two connections: 10:00:00-10:00:02, then 10:00:12-10:00:14.
            plan = {'uploadUrl': origin + '/files/recording.mp4', 'segments': [
                {'url': origin + '/files/one.mp4', 'startedAtUtc': '2026-12-24T10:00:00.000Z', 'endedAtUtc': '2026-12-24T10:00:02.000Z'},
                {'url': origin + '/files/two.mp4', 'startedAtUtc': '2026-12-24T10:00:12.000Z', 'endedAtUtc': '2026-12-24T10:00:14.000Z'}]}
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({'data': plan if len(posts) == 1 else None}).encode())

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Endpoint)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        receipt = {'id': 'job', 'claimToken': 'claim'}
        stitch_recording.run(Client(f'http://127.0.0.1:{server.server_port}', 'w' * 32), receipt)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        assert not thread.is_alive()

    assert [(path, auth) for path, auth, _ in posts] == [('/api/internal/jobs/stitch_recording', 'Bearer ' + 'w' * 32)] * 2
    assert posts[0][2] == receipt
    assert posts[1][2] == {**receipt, 'result': {'recordingStatus': status, 'durationSeconds': 4,
                                                 'gaps': [{'afterSeconds': 2, 'seconds': 10}]}}
    if broken:
        assert uploads == []
        return
    [(path, content_type, joined)] = uploads
    assert (path, content_type) == ('/files/recording.mp4', 'video/mp4')
    (tmp_path / 'joined.mp4').write_bytes(joined)
    assert _length(tmp_path / 'joined.mp4') == pytest.approx(4, abs=0.3)
