"""Interview controller independent of speech transport (wired by later parts)."""
import asyncio
import copy
import json
import time
from datetime import timedelta
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener

from interviewer import clock
from interviewer.backup import Backup
from interviewer.contracts import timestamp, validate
from interviewer.memory import Memory
from interviewer.plan_state import PlanState
from jobs.runner import NoRedirect


class Session:
    def __init__(self, dispatch, backup_dir, summariser):
        validate('dispatch', dispatch)
        self.dispatch = copy.deepcopy(dispatch)
        self.clock = clock.Clock(dispatch['endAt'], dispatch['closingMinutes'])
        self.plan = PlanState(copy.deepcopy(dispatch['plan']))
        self.memory = Memory(dispatch)
        self.backup = Backup(backup_dir, dispatch['sessionId'])
        self.summariser = summariser
        self.started_at = clock.utcnow().isoformat()
        self.events, self.usage, self.tasks = [], [], []
        self.end_status = self.ended_at = self.ended_reason = None
        self.paused = self.accepted = self.closed = False
        self.recording_allowed = True
        self.intro = None
        self.care_pause = False
        self.intro_done = asyncio.Event()
        self.turn_lock = asyncio.Lock()
        self.io_lock = asyncio.Lock()
        self.push_lock = asyncio.Lock()
        saved = self.backup.read()
        if saved:
            if saved['sessionId'] != dispatch['sessionId'] or saved['endAt'] != dispatch['endAt']:
                raise ValueError('Backup does not match dispatch.')
            if not self.clock.remaining():
                raise ValueError('Backup is past the session deadline.')
            for name in ('started_at', 'events', 'usage', 'end_status', 'ended_at', 'ended_reason', 'paused'):
                setattr(self, name, saved[name])
            self.intro = saved.get('intro')
            self.care_pause = saved.get('care_pause', False)
            self.plan.__dict__.update(saved['plan'])
            self.memory.__dict__.update(saved['memory'])
            self.recording_allowed = self.end_status is None
        else:
            # Skip only before starting a topic; restored answers are in progress.
            self.plan.skip_optional(self.clock.before_closing())

    def begin(self):
        """The candidate has arrived. A room is ready minutes before the interview, so the call and
        its first topic start here, not when this worker did. The booked end stays."""
        if self.memory.transcript:
            return
        self.started_at = self.plan.started_at = clock.utcnow().isoformat()
        self.plan.skip_optional(self.clock.before_closing())

    def start_intro(self):
        minutes = self.dispatch['rubric'].get('sectionMinutes', {}).get('intro', 2)
        deadline = min(clock.utcnow() + timedelta(minutes=minutes),
                       self.clock.end_at - timedelta(minutes=self.dispatch['closingMinutes']))
        self.intro = dict(deadline=deadline.isoformat(), followups=0, answered=False, done=False)
        self._checkpoint()

    def intro_remaining(self):
        return max(0, (timestamp(self.intro['deadline']) - clock.utcnow()).total_seconds())

    def finish_intro(self):
        self.intro['done'] = True
        self.intro['ended_at'] = clock.utcnow().isoformat()
        self.intro_done.set()
        self.plan.started_at = clock.utcnow().isoformat()
        self.plan.skip_optional(self.clock.before_closing())
        self._checkpoint()

    @property
    def introducing(self):
        return self.intro is not None and not self.intro['done']

    def _event(self, kind):
        self.events.append(dict(at=clock.utcnow().isoformat(), type=kind, data={}))

    def _snapshot(self):
        return copy.deepcopy(dict(sessionId=self.dispatch['sessionId'], endAt=self.dispatch['endAt'],
                                  started_at=self.started_at, events=self.events, usage=self.usage, intro=self.intro,
                                  care_pause=self.care_pause,
                                  end_status=self.end_status, ended_at=self.ended_at,
                                  ended_reason=self.ended_reason, paused=self.paused,
                                  plan=self.plan.__dict__, memory=self.memory.__dict__))

    def _checkpoint(self):
        if self.closed:
            return
        snapshot = self._snapshot()
        async def write():
            async with self.io_lock:
                await asyncio.to_thread(self.backup.write, snapshot)
        self.tasks.append(asyncio.create_task(write()))

    async def drain(self):
        while self.tasks:
            tasks, self.tasks = self.tasks, []
            await asyncio.gather(*tasks)

    def record(self, speaker, heard_text, start_at, end_at, *, interrupted=False, kind=None):
        if not self.recording_allowed:
            raise ValueError('Session no longer accepts transcript lines.')
        start, end = timestamp(start_at.isoformat()), timestamp(end_at.isoformat())
        if speaker not in ('ai', 'candidate') or not heard_text or end < start:
            raise ValueError('Invalid heard transcript line.')
        introduction_answer = (speaker == 'candidate' and self.intro and self.intro['done']
                               and start < timestamp(self.intro['ended_at']))
        topic = None if self.introducing or introduction_answer else self.plan.current
        line = dict(seq=len(self.memory.transcript) + 1, speaker=speaker, text=heard_text,
                    startAt=start.isoformat(), endAt=end.isoformat(), interrupted=interrupted,
                    topicId=topic['id'] if topic else None,
                    kind=kind or ('answer' if speaker == 'candidate' else 'question'))
        # Validate at the same boundary used by the eventual transport.
        if line['kind'] not in ('question', 'cross', 'followup', 'answer', 'filler', 'closing') or type(interrupted) is not bool:
            raise ValueError('Invalid transcript kind or interruption flag.')
        self.memory.append(line)
        self._checkpoint()

    def gate(self):
        if self.closed or self.end_status:
            return 'ended'
        if self.clock.remaining() == 0:
            self._finish('Dropped' if self.paused else 'Completed',
                         'candidate_dropped' if self.paused else 'time_up')
            return 'ended'
        if self.paused:
            return 'paused'
        if self.care_pause:
            return 'care'
        if self.clock.closing_due():
            return 'closing'
        if self.introducing:
            return 'intro'
        topic = self.plan.current
        if topic:
            elapsed = (clock.utcnow() - timestamp(self.plan.started_at)).total_seconds()
            if elapsed >= topic['budgetSeconds'] + 30:
                self.end_topic(forced=True)
                return 'next_topic'
            return 'nudge' if elapsed >= topic['budgetSeconds'] else 'topic'
        if self.clock.before_closing() > 300:
            if not self.plan.extra_time:
                self.plan.extra_time = True
                self._event('extra_time')
                self._checkpoint()
            return 'extra_time'
        return 'closing'

    def context(self):
        topic = None if self.introducing else self.plan.current
        status = (f'topic={topic["id"] if topic else "none"}; '
                  f'remainingSeconds={int(self.clock.remaining())}; '
                  f'crossRemaining={self.plan.cross_budget - self.plan.cross_used}; '
                  f'extraTime={self.plan.extra_time}; paused={self.paused}')
        return self.memory.context(status, topic)

    def reserve_question(self):
        if self.gate() != 'extra_time':
            return None
        question = self.plan.reserve_question()
        self._checkpoint()
        return question

    def cross(self, verdict):
        if self.gate() not in ('topic', 'nudge'):
            return False
        result = self.plan.cross(verdict)
        self._event('judge')
        self._checkpoint()
        return result

    def end_topic(self, *, forced=False):
        if self.closed or self.end_status or self.paused or self.care_pause:
            return
        topic_id = self.plan.finish('partial' if forced else 'done')
        if topic_id is None:
            return
        self.plan.skip_optional(self.clock.before_closing())
        self._event('forced_topic_end' if forced else 'topic_end')
        lines = copy.deepcopy([x for x in self.memory.transcript if x['topicId'] == topic_id])
        through = len(self.memory.transcript)
        async def summarise():
            try:
                summary = await asyncio.wait_for(self.summariser.summarise(lines), timeout=20)
                keys = ('covered', 'claims', 'weakAnswers', 'openThreads')
                if set(summary) != set(keys) or any(not isinstance(summary[k], list) or any(not isinstance(x, str) for x in summary[k]) for k in keys):
                    raise ValueError('Invalid topic summary.')
            except (TimeoutError, ValueError, OSError):
                # Evidence stays verbatim if a summary provider fails.
                self._event('warning')
            else:
                self.memory.summarise(topic_id, summary, through)
                next(x for x in self.plan.results if x['id'] == topic_id)['summary'] = summary
            self._checkpoint()
        self.tasks.append(asyncio.create_task(summarise()))
        self._checkpoint()

    def disconnect(self):
        if not self.end_status and not self.closed:
            self.paused = True
            self._event('disconnect')
            self._checkpoint()

    def rejoin(self):
        if self.gate() == 'ended':
            raise ValueError('The session deadline has passed.')
        self.paused = False
        self._event('rejoin')
        self._checkpoint()

    def _finish(self, status, reason):
        if self.end_status or self.closed:
            return
        self.end_status, self.ended_reason = status, reason
        self.ended_at = min(clock.utcnow(), self.clock.end_at).isoformat()
        self.recording_allowed = False
        if self.plan.current:
            self.plan.finish('partial')
        while self.plan.current:
            self.plan.finish('skipped')
        self._checkpoint()

    def end_interview(self, reason):
        if reason not in ('candidate_ended', 'abuse'):
            raise ValueError('Only candidate stop or abuse may end the interview through a tool.')
        self._finish('Left' if reason == 'candidate_ended' else 'Stopped', reason)

    async def room_deleted(self):
        self.closed = True
        self.recording_allowed = False
        await self.drain()
        async with self.io_lock:
            await asyncio.to_thread(self.backup.delete)

    async def cancel(self):
        await self.room_deleted()

    def _post(self, body):
        request = Request(self.dispatch['endPushUrl'], data=json.dumps(body).encode(),
                          headers={'Authorization': 'Bearer ' + self.dispatch['agentToken'],
                                   'Content-Type': 'application/json'}, method='POST')
        with build_opener(NoRedirect).open(request, timeout=15) as response:
            return response.status

    async def push_end(self):
        async with self.push_lock:
            if self.accepted:
                return True
            if self.closed or not self.end_status:
                raise ValueError('End the session before pushing its transcript.')
            await self.drain()
            body = dict(sessionId=self.dispatch['sessionId'], endedReason=self.ended_reason,
                        endStatus=self.end_status, startedAt=self.started_at, endedAt=self.ended_at,
                        transcript=self.memory.transcript, topics=self.plan.results,
                        events=self.events, usage=self.usage)
            validate('end-push', body)
            deadline = time.monotonic() + 120
            for attempt in range(5):
                try:
                    status = await asyncio.to_thread(self._post, body)
                except HTTPError as error:
                    status = error.code
                except (URLError, TimeoutError, OSError):
                    status = 503
                if status == 200:
                    self.accepted = True
                    await self.room_deleted()
                    return True
                if status == 410:
                    # Deleted or consent withdrawn: the web app keeps nothing, so neither does this disk.
                    await self.room_deleted()
                    return False
                if status < 500 and status != 429:
                    break
                delay = (2, 5, 10, 20, 0)[attempt]
                if attempt == 4 or time.monotonic() + delay + 15 > deadline:
                    break
                await asyncio.sleep(delay)
            return False
