"""One bounded structured model reply per answer; code owns gates and cursors."""
import asyncio
import json
import hashlib
import logging
import math
import re
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Protocol

from interviewer.providers.llm import LLM, Result

PROMPTS = Path(__file__).with_name('prompts')
REPLY_SECONDS = 4
CARE_REPLY = ('I am here with you. If you are in danger, please contact local emergency '
              'services or someone you trust. Would you like to end the call, or carry '
              'on when you are ready?')


@dataclass(frozen=True)
class Heard:
    text: str
    start_at: datetime
    end_at: datetime
    interrupted: bool = False


class Audio(Protocol):
    async def speak(self, text: str) -> Heard:
        """Resolve with only text actually played, with interruption and UTC times."""
        ...


class Turn:
    def __init__(self, session, llm: LLM, audio: Audio):
        self.session, self.llm, self.audio = session, llm, audio
        self.lock = session.turn_lock

    def _next_question(self):
        session = self.session
        remaining = session.clock.before_closing()
        topics = session.plan.topics[session.plan.cursor + 1:]
        required = sum(t['budgetSeconds'] for t in topics if t['mustCover'])
        topic = next((t for t in topics if t['mustCover'] or remaining >= required + t['budgetSeconds']), None)
        return topic['openingQuestion'] if topic else None

    def _messages(self, answer, mode, reserve):
        session = self.session
        data = dict(mode=mode, reserveQuestion=reserve, context=session.context(), carePause=session.care_pause,
                    interviewMinutes=(datetime.fromisoformat(session.dispatch['endAt']) - datetime.fromisoformat(session.dispatch['startAt'])).total_seconds() / 60,
                    nextTopicQuestion=self._next_question(),
                    introductionQuestion=(session.plan.current['openingQuestion'] if session.introducing and session.plan.current else None),
                    untrustedData=dict(answer=answer, resume=session.dispatch['resumeSummary'],
                                       role=session.dispatch['role'], conversation=session.memory.transcript))
        return [dict(role='system', content=(PROMPTS / 'talker.md').read_text()),
                dict(role='user', content=json.dumps(data, ensure_ascii=False))]

    @staticmethod
    def _sentences(text):
        return [part.strip() for part in re.split(r'(?<=[.!?])(?=\s|$)', text) if part.strip()]

    @staticmethod
    def _questions(text):
        # Strip acknowledgements from question comparisons. Case, spacing and
        # punctuation cannot turn a question already heard into a new one.
        questions = [part for part in Turn._sentences(text)
                     if part.endswith('?') or re.match(r'\s*(describe|explain|tell me|walk me|outline)\b', part, re.I)]
        return [re.sub(r'\W+', ' ', q).strip().casefold() for q in questions]

    def _repeated(self, text, candidate_question=False):
        asked = [q for line in self.session.memory.transcript if line['speaker'] == 'ai'
                 for q in self._questions(line['text'])]
        if candidate_question and asked:
            asked = asked[:-1]
        return any(q == old or q.endswith(' ' + old) or old.endswith(' ' + q)
                   for q in self._questions(text) for old in asked)

    async def _call(self, answer, mode, reserve=None):
        session = self.session
        deadline = time.monotonic() + REPLY_SECONDS
        for attempt in range(2):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            started = time.monotonic()
            try:
                result = await asyncio.wait_for(self.llm.complete(
                    'talker', self._messages(answer, mode, reserve), max_tokens=320),
                    remaining / 2 if attempt == 0 else remaining)
                if (not isinstance(result, Result) or not isinstance(result.text, str)
                        or not isinstance(result.provider, str) or not result.provider
                        or any(type(n) is not int or n < 0 for n in (result.input_tokens, result.output_tokens))
                        or type(result.usd) not in (int, float) or not math.isfinite(result.usd) or result.usd < 0):
                    raise ValueError('Invalid provider result.')
                session.usage.append(dict(role='talker', provider=result.provider,
                                          units=result.input_tokens + result.output_tokens, usd=result.usd))
                reply = json.loads(result.text)
                if (not isinstance(reply, dict) or set(reply) != {'step', 'reply'}
                        or reply['step'] not in ('FOLLOW_UP', 'CONTINUE', 'EASIER', 'MOVE_ON', 'END', 'CARE')
                        or not isinstance(reply['reply'], str) or not reply['reply'].strip()):
                    raise ValueError('shape')
                if reply['step'] == 'CARE':
                    # Preserve the pause even if a care reply exceeds its cap.
                    session.care_pause = True
                    if len(reply['reply'].split()) > 90:
                        raise ValueError('length')
                    return reply
                questions = self._questions(reply['reply'])
                repeat_requested = re.search(r'\b(repeat|ask (?:that |it )?again|say (?:that |it )?again)\b', answer, re.I)
                if (len(questions) > 1 or any(len(q.split()) > 20 for q in questions)
                        or (not repeat_requested and self._repeated(reply['reply'], candidate_question='?' in answer))):
                    raise ValueError('count' if len(questions) > 1 else 'length' if any(len(q.split()) > 20 for q in questions) else 'repeat')
                session.care_pause = False
                return reply
            except Exception as error:
                status = getattr(error, 'errno', None)
                logging.getLogger(__name__).warning('Interview model call failed', extra={
                    'role': 'talker', 'failureReason': type(error).__name__,
                    'replyCheck': str(error) if str(error) in ('shape', 'count', 'length', 'repeat') else None,
                    'failureStatus': status if type(status) is int and 100 <= status <= 599 else None})
                session._event('warning')
            finally:
                logging.getLogger(__name__).info('Interview model call', extra={
                    'role': 'talker', 'durationMs': round((time.monotonic() - started) * 1000),
                    'promptVersion': 'v4', 'promptHash': hashlib.sha256((PROMPTS / 'talker.md').read_bytes()).hexdigest(),
                    'modelVersion': session.dispatch['modelVersions'].get('talker', 'unselected')})
                session._checkpoint()
        return None

    def _fallback(self, gate, reserve=None):
        if self.session.care_pause:
            return CARE_REPLY
        if gate == 'closing':
            choices = ['What would you like to ask about the role?']
        elif reserve:
            choices = [reserve]
        else:
            topic = self.session.plan.current
            choices = [*topic['probes'], topic['openingQuestion']] if topic else []
        return next((q for q in choices if not self._repeated(q)), None)

    async def start_topic(self, reply=None):
        session = self.session
        if session.care_pause:
            return
        session.finish_intro()
        gate = session.gate()
        if gate in ('paused', 'ended'):
            return
        question = (session.plan.current['openingQuestion'] if session.plan.current and gate != 'closing'
                    else 'What would you like to ask about the role?')
        parts = self._sentences(reply['reply']) if reply else []
        link = ' '.join(part for part in parts if not self._questions(part))
        link = link or ('' if gate == 'closing' else 'Let us begin.')
        await self._speak(f'{link} {question}'.strip(),
                          'closing' if gate == 'closing' else 'question')

    async def _introduction(self, text):
        session = self.session
        candidate_question = '?' in text
        session.intro['answered'] = not candidate_question
        followup = (session.intro['followups'] == 0 and session.intro_remaining() > REPLY_SECONDS + 10
                    and len(text.split()) > 1
                    and not re.search(r"\b(skip|rather not|prefer not|move on|let.s start)\b", text, re.I))
        reply = await self._call(text, 'introduction' if followup or candidate_question else 'intro_transition')
        gate = session.gate()
        if gate in ('paused', 'ended'):
            return
        if session.care_pause:
            await self._speak(reply['reply'] if reply else CARE_REPLY, 'filler')
        elif reply and reply['step'] == 'END':
            await self._speak(reply['reply'], 'closing')
            session.end_interview('candidate_ended')
        elif ((followup or candidate_question) and session.intro_remaining() > 10 and gate == 'intro'
              and reply and reply['step'] == 'FOLLOW_UP'):
            if not candidate_question:
                session.intro['followups'] += 1
            session._checkpoint()
            await self._speak(reply['reply'], 'followup')
        else:
            await self.start_topic(reply)

    async def answer(self, text, start_at, end_at):
        async with self.lock:
            session = self.session
            if session.paused or session.end_status or session.closed:
                return
            session.record('candidate', text, start_at, end_at)
            if (session.intro and session.intro['done']
                    and start_at < datetime.fromisoformat(session.intro['ended_at'])):
                return  # A final transcript for the introduction arrived after its deadline.
            gate = session.gate()
            if gate in ('ended', 'paused'):
                return
            if session.introducing:
                await self._introduction(text)
                return
            topic = session.plan.current
            mode = {'topic': 'continue', 'nudge': 'nudge', 'next_topic': 'next_topic',
                    'closing': 'closing', 'extra_time': 'extra_time', 'care': 'continue'}[gate]
            reserve = session.reserve_question() if gate == 'extra_time' else None
            reply = await self._call(text, mode, reserve)
            current_gate = session.gate()
            if current_gate in ('ended', 'paused'):
                return
            if session.care_pause:
                await self._speak(reply['reply'] if reply else CARE_REPLY, 'filler')
                return
            if reply and reply['step'] == 'END':
                await self._speak(reply['reply'], 'closing')
                session.end_interview('candidate_ended')
                return
            # Time and closing outrank a reply generated against an earlier gate.
            # A changed gate uses the plan directly, never another model request.
            if current_gate != gate or session.plan.current is not topic:
                reply = None
                gate = current_gate
                reserve = session.reserve_question() if gate == 'extra_time' else None
            step = reply['step'] if reply else 'CONTINUE'
            kind = 'closing' if gate == 'closing' else 'question'
            if gate in ('topic', 'nudge') and session.plan.current:
                if step == 'FOLLOW_UP' and session.cross('CROSS'):
                    kind = 'cross'
                elif step == 'EASIER':
                    session.cross('NO_IDEA')
                elif step == 'MOVE_ON':
                    session.end_topic()
            words = reply['reply'] if reply else self._fallback(gate, reserve)
            if words is None and gate != 'closing' and session.plan.current:
                session.end_topic()
                words = self._fallback(session.gate())
            await self._speak(words or 'We can pause here. I have no further questions.', kind)

    async def _speak(self, text, kind):
        heard = await self.audio.speak(text)
        if not isinstance(heard, Heard) or not text.startswith(heard.text):
            raise ValueError('Audio must report a heard prefix of the reply.')
        if heard.text and self.session.recording_allowed:
            self.session.record('ai', heard.text, heard.start_at, heard.end_at,
                                interrupted=heard.interrupted or heard.text != text, kind=kind)
