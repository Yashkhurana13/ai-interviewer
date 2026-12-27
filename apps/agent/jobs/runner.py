"""A serial worker. All data access stays behind authenticated web endpoints."""
import argparse
import importlib
import json
import os
from pathlib import Path
import re
import signal
import threading
from urllib.parse import urlparse
from urllib.request import Request, HTTPRedirectHandler, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):
        return None


class Client:
    def __init__(self, base_url, secret):
        url = urlparse(base_url)
        if (url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1'))) or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ('', '/'):
            raise ValueError('JOB_WEB_URL must use HTTPS, or local HTTP.')
        if len(secret) < 32:
            raise ValueError('Set JOB_WORKER_SECRET to at least 32 characters before starting the runner.')
        self.base_url = base_url.rstrip('/')
        self.secret = secret

    def post(self, action, body):
        request = Request(f'{self.base_url}/api/internal/jobs/{action}',
                          data=json.dumps(body).encode(), headers={
                              'Authorization': f'Bearer {self.secret}',
                              'Content-Type': 'application/json'}, method='POST')
        # Fixed-purpose routes never redirect. Do not send credentials to another host.
        with build_opener(NoRedirect).open(request, timeout=50) as response:
            return json.load(response)['data']


def run_once(client):
    job = client.post('claim', {})
    if job is None:
        return False
    receipt = {'id': job['id'], 'claimToken': job['claimToken']}
    try:
        kind = job['type']
        if not re.fullmatch(r'[a-z][a-z0-9_]{0,99}', kind):
            raise ValueError('Unknown job type')
        # Only checked-in handler files are executable; a row cannot name an import path.
        if not Path(__file__).with_name('handlers').joinpath(f'{kind}.py').is_file():
            raise ValueError('Unknown job type')
        importlib.import_module(f'jobs.handlers.{kind}').run(client, receipt)
    except Exception:
        client.post('fail', receipt)
    return True


def poll(client, stop, interval=10):
    while not stop.is_set():
        try:
            if run_once(client):
                continue
        except Exception:
            # Never print response bodies, payloads, URLs or authentication headers.
            print('Job request failed; polling will retry.', flush=True)
        stop.wait(interval)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--once', action='store_true', help='Poll and handle at most one job.')
    args = parser.parse_args()
    client = Client(os.environ['JOB_WEB_URL'], os.environ['JOB_WORKER_SECRET'])
    if args.once:
        run_once(client)
        return
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    poll(client, stop)


if __name__ == '__main__':
    main()
