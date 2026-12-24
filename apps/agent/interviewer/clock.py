"""The absolute server deadline survives pauses and process restarts."""
from datetime import datetime, timezone
from interviewer.contracts import timestamp


def utcnow():
    return datetime.now(timezone.utc)


class Clock:
    def __init__(self, end_at, closing_minutes):
        self.end_at = timestamp(end_at)
        self.closing_seconds = closing_minutes * 60

    def remaining(self):
        return max(0, (self.end_at - utcnow()).total_seconds())

    def before_closing(self):
        return max(0, self.remaining() - self.closing_seconds)

    def closing_due(self):
        return self.before_closing() == 0
