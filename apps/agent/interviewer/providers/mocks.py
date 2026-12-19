"""Explicit non-production provider entry point; never selected by a profile."""
import os
from interviewer.plan_state import empty_summary


class Summariser:
    def __init__(self):
        if os.getenv('APP_ENV', 'development') not in ('development', 'test'):
            raise ValueError('Mock providers are for local checks only.')

    async def summarise(self, lines):
        summary = empty_summary()
        summary['covered'] = [line['text'] for line in lines if line['speaker'] == 'candidate']
        return summary
