"""Bounded sequential answer -> acknowledgement -> gate -> judge -> reply path."""
import asyncio
import json
import hashlib
import logging
import math
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Protocol

from interviewer import clock
from interviewer.fillers import Fillers
from interviewer.providers.llm import LLM, Result

PROMPTS = Path(__file__).with_name('prompts')
TIMEOUTS = {'judge': .8, 'frontier': 4, 'talker': 4}
REPEAT = 'Sorry, could you say that once more?'
TOOLS = [
    dict(name='end_topic', strict=True,
         description='Finish the current topic after its questions are covered. Use only during a topic. Do not use during closing or to stop the call. Takes no parameters and returns only completion status.',
         parameters=dict(type='object', properties={}, additionalProperties=False, required=[])),
    dict(name='end_interview', strict=True,
         description='Stop this interview for candidate stop or abuse. Never use for time expiry or a weak answer. Reason must be candidate_ended or abuse. Returns only completion status, never a score.',
         parameters=dict(type='object', properties={'reason': {'type': 'string', 'enum': ['candidate_ended', 'abuse']}},
                         required=['reason'], additionalProperties=False)),
]


@dataclass(frozen=True)
class Heard:
    text: str
    start_at: datetime
    end_at: datetime
    interrupted: bool = False


class Audio(Protocol):
    async def play_clip(self, path: Path) -> None: ...
    async def speak(self, text: str) -> Heard:
        """Resolve with only text actually played, with interruption and UTC times."""
        ...


class Turn:
    def __init__(self, session, llm: LLM, audio: Audio):
        self.session, self.llm, self.audio = session, llm, audio
        self.fillers = Fillers()
        self.lock = session.turn_lock

    def _messages(self, role, answer, mode, reserve):
        session = self.session
        # Never put dispatch brief or any candidate-derived material in system.
        data = dict(mode=mode, reserveQuestion=reserve, context=session.context(),
                    untrustedData=dict(answer=answer, resume=session.dispatch['resumeSummary']))
        return [dict(role='system', content=(PROMPTS / f'{role}.md').read_text()),
                dict(role='user', content=json.dumps(data, ensure_ascii=False))]

    async def _call(self, role, answer, mode, reserve=None):
        session = self.session
        started = time.monotonic()
        try:
            result = await asyncio.wait_for(self.llm.complete(
                role, self._messages(role, answer, mode, reserve),
                tools=TOOLS if role == 'talker' else [],
                max_tokens=8 if role == 'judge' else 160), TIMEOUTS[role])
            if (not isinstance(result, Result) or not isinstance(result.text, str)
                    or not isinstance(result.provider, str) or not result.provider
                    or any(type(n) is not int or n < 0 for n in (result.input_tokens, result.output_tokens))
                    or type(result.usd) not in (int, float) or not math.isfinite(result.usd) or result.usd < 0):
                raise ValueError('Invalid provider result.')
            session.usage.append(dict(role=role, provider=result.provider,
                                      units=result.input_tokens + result.output_tokens, usd=result.usd))
            if role == 'judge':
                if result.text not in ('CROSS', 'NO', 'NO_IDEA') or result.tool is not None:
                    raise ValueError('Invalid judge verdict.')
            elif (not result.text.strip() or (role == 'frontier' and
                    (len(result.text.split()) > 30 or result.tool is not None))):
                raise ValueError('Invalid spoken reply.')
            return result
        except (TimeoutError, OSError, ValueError):
            session._event('warning')
            return None
        finally:
            logging.getLogger(__name__).info('Interview model call', extra={
                'role': role, 'durationMs': round((time.monotonic() - started) * 1000),
                'promptVersion': 'v1',
                'promptHash': hashlib.sha256((PROMPTS / f'{role}.md').read_bytes()).hexdigest(),
                'modelVersion': session.dispatch['modelVersions'].get(role, 'unselected')})
            session._checkpoint()

    async def _tool(self, tool, gate, text):
        if tool is None:
            return
        session = self.session
        if isinstance(tool, dict) and set(tool) == {'name', 'arguments'}:
            name, args = tool['name'], tool['arguments']
            if name == 'end_topic' and args == {} and gate in ('topic', 'nudge', 'next_topic'):
                session.end_topic()
                await self._after_gate(text)
                return
            if (name == 'end_interview' and isinstance(args, dict) and set(args) == {'reason'}
                    and args['reason'] in ('candidate_ended', 'abuse')):
                session.end_interview(args['reason'])
                return
        session._event('warning')
        session._checkpoint()

    async def answer(self, text, start_at, end_at):
        async with self.lock:
            session = self.session
            if session.paused or session.end_status or session.closed:
                return
            # Capture belongs to the topic answered, before a gate advances it.
            session.record('candidate', text, start_at, end_at)
            await self.audio.play_clip(self.fillers.pick())
            gate = session.gate()
            if gate in ('ended', 'paused'):
                return
            mode = {'topic': 'continue', 'nudge': 'nudge', 'next_topic': 'next_topic',
                    'closing': 'closing', 'extra_time': 'extra_time'}[gate]
            reserve = session.reserve_question() if gate == 'extra_time' else None
            reply, kind = None, 'closing' if gate == 'closing' else 'question'
            if (gate == 'topic' and len(text.split()) >= 20
                    and session.plan.cross_used < session.plan.cross_budget):
                judge = await self._call('judge', text, mode)
                if session.gate() != gate:
                    return await self._after_gate(text)
                verdict = judge.text if judge else 'NO'
                if session.cross(verdict):
                    reply = await self._call('frontier', text, mode)
                    kind = 'cross' if reply else 'question'
                elif verdict == 'NO_IDEA':
                    mode = 'kind_move_on'
            if session.gate() != gate:
                return await self._after_gate(text)
            reply = reply or await self._call('talker', text, mode, reserve)
            if session.gate() != gate:
                return await self._after_gate(text)
            await self._speak(reply.text if reply else REPEAT, kind)
            if reply:
                await self._tool(reply.tool, gate, text)

    async def _after_gate(self, text):
        gate = self.session.gate()
        if gate in ('ended', 'paused'):
            return
        mode = {'topic': 'next_topic', 'nudge': 'nudge', 'next_topic': 'next_topic',
                'closing': 'closing', 'extra_time': 'extra_time'}[gate]
        reserve = self.session.reserve_question() if gate == 'extra_time' else None
        reply = await self._call('talker', text, mode, reserve)
        # Never recursively generate if a slow provider crosses another gate.
        if self.session.gate() == gate:
            await self._speak(reply.text if reply else REPEAT, 'closing' if gate == 'closing' else 'question')
            if reply:
                await self._tool(reply.tool, gate, text)

    async def _speak(self, text, kind):
        heard = await self.audio.speak(text)
        if not isinstance(heard, Heard) or not text.startswith(heard.text):
            raise ValueError('Audio must report a heard prefix of the reply.')
        if heard.text and self.session.recording_allowed:
            self.session.record('ai', heard.text, heard.start_at, heard.end_at,
                                interrupted=heard.interrupted or heard.text != text, kind=kind)
