"""Atomic private crash files; callers serialize writes and deletion."""
import json
import os
from pathlib import Path


class Backup:
    def __init__(self, directory, session_id):
        self.directory = Path(directory)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.directory.chmod(0o700)
        self.path = self.directory / f'{session_id}.json'

    def write(self, snapshot):
        temporary = self.path.with_suffix('.json.tmp')
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(snapshot, stream, ensure_ascii=False, allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(self.path)

    def read(self):
        return json.loads(self.path.read_text()) if self.path.exists() else None

    def delete(self):
        self.path.unlink(missing_ok=True)
        self.path.with_suffix('.json.tmp').unlink(missing_ok=True)
