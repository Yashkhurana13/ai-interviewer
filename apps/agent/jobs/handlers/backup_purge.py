"""Remove only abandoned crash files older than two days on the agent disk."""
from datetime import datetime, timezone
from pathlib import Path


def run(directory):
    directory = Path(directory)
    cutoff = datetime.now(timezone.utc).timestamp() - 2 * 24 * 60 * 60
    if directory.exists():
        for path in directory.iterdir():
            if path.is_file() and (path.name.endswith('.json') or path.name.endswith('.json.tmp')) and path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
