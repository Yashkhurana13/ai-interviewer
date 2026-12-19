"""Code owns topic and reserve cursors and the per-topic cross limit."""
from interviewer import clock


def empty_summary():
    return {key: [] for key in ('covered', 'claims', 'weakAnswers', 'openThreads')}


class PlanState:
    def __init__(self, plan):
        self.topics = plan['topics']
        self.reserve = plan['reserveBank']
        self.cursor = 0
        self.started_at = clock.utcnow().isoformat()
        self.results = []
        self.cross_used = 0
        self.cross_budget = 3
        self.struggling = False
        self.extra_time = False
        self.reserve_cursor = 0
        self.used_reserve = []

    @property
    def current(self):
        return self.topics[self.cursor] if self.cursor < len(self.topics) else None

    def finish(self, status):
        topic = self.current
        if topic is None:
            return None
        self.results.append(dict(id=topic['id'], status=status, crossUsed=self.cross_used,
                                 summary=empty_summary()))
        self.cursor += 1
        self.started_at = clock.utcnow().isoformat()
        self.cross_used, self.cross_budget = 0, 3
        return topic['id']

    def skip_optional(self, remaining):
        required = sum(t['budgetSeconds'] for t in self.topics[self.cursor:] if t['mustCover'])
        while self.current and not self.current['mustCover'] and remaining < required + self.current['budgetSeconds']:
            self.finish('skipped')

    def cross(self, verdict):
        if verdict not in ('CROSS', 'NO', 'NO_IDEA'):
            raise ValueError('Expected a judge verdict.')
        if verdict == 'NO_IDEA':
            self.cross_budget = self.cross_used
            self.struggling = True
        if verdict == 'CROSS' and self.current and self.cross_used < self.cross_budget:
            self.cross_used += 1
            return True
        return False

    def reserve_question(self):
        kind = 'technical' if self.reserve_cursor % 2 == 0 else 'behavioural'
        available = [q for q in self.reserve if q['id'] not in self.used_reserve]
        question = next((q for q in available if q['kind'] == kind), next(iter(available), None))
        if question is None:
            return None
        self.used_reserve.append(question['id'])
        self.reserve_cursor += 1
        return question['easierVariant'] if self.struggling else question['question']
