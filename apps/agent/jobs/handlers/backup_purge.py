"""Remove only abandoned crash files older than two days on the agent disk."""
import os
from datetime import datetime, timezone
from pathlib import Path


def run(client, receipt):
    directory = Path(os.environ['BACKUP_DIR'])
    cutoff = datetime.now(timezone.utc).timestamp() - 2 * 24 * 60 * 60
    if directory.exists():
        for path in directory.iterdir():
            if path.is_file() and (path.name.endswith('.json') or path.name.endswith('.json.tmp')) and path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
    # Retry-safe local deletion precedes acknowledgement of this job's claim.
    client.post('backup_purge', receipt)
