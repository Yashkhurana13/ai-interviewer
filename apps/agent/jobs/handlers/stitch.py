"""Join one interview's recording segments into one file with ffmpeg on this machine.

The runner has no storage keys. The web service gives it short-lived private links,
and gets back only the result: the joined file's length and the silences between connections.
"""
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen

TRANSFER_SECONDS = 300
JOIN_SECONDS = 600


def _seconds(start, end):
    return max(0, round((datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds()))


def timeline(segments):
    """Length of the joined file, and each silence between two connections."""
    position, gaps = 0, []
    for index, segment in enumerate(segments):
        if index:
            gap = _seconds(segments[index - 1]['endedAtUtc'], segment['startedAtUtc'])
            if gap:
                gaps.append({'afterSeconds': position, 'seconds': gap})
        position += _seconds(segment['startedAtUtc'], segment['endedAtUtc'])
    return position, gaps


def join(paths, target):
    """Copy the streams into one file without re-encoding. False means the segments stay the recording."""
    listing = target.with_suffix('.txt')
    listing.write_text(''.join(f"file '{path.as_posix()}'\n" for path in paths))
    try:
        done = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0',
                               '-i', str(listing), '-c', 'copy', '-movflags', '+faststart', str(target)],
                              capture_output=True, timeout=JOIN_SECONDS)
    except (OSError, subprocess.TimeoutExpired):
        return False
    # ffmpeg skips a segment it cannot read and still exits 0. Any reported error means a segment
    # may be missing from the joined file, so the join does not count.
    return done.returncode == 0 and not done.stderr and target.is_file() and target.stat().st_size > 0


def _download(url, path):
    with urlopen(Request(url), timeout=TRANSFER_SECONDS) as response, path.open('wb') as file:
        while chunk := response.read(1 << 20):
            file.write(chunk)


def _upload(url, path):
    with path.open('rb') as file:
        request = Request(url, data=file, method='PUT',
                          headers={'Content-Type': 'video/mp4', 'Content-Length': str(path.stat().st_size)})
        with urlopen(request, timeout=TRANSFER_SECONDS):
            pass


def run(client, receipt):
    plan = client.post('stitch_recording', receipt)
    segments = plan['segments']
    duration, gaps = timeline(segments)
    stitched = False
    if segments:
        # The files are personal data: the folder is removed when this block ends, also on failure.
        with tempfile.TemporaryDirectory() as folder:
            paths = [Path(folder, f'segment-{index}.mp4') for index in range(len(segments))]
            for segment, path in zip(segments, paths):
                _download(segment['url'], path)
            target = Path(folder, 'recording.mp4')
            if join(paths, target):
                _upload(plan['uploadUrl'], target)
                stitched = True
    client.post('stitch_recording', {**receipt, 'result': {
        'recordingStatus': 'stitched' if stitched else 'segments_only', 'durationSeconds': duration, 'gaps': gaps}})
