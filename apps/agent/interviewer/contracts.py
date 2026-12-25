"""Validate the pinned JSON Schema vocabulary without an extra runtime dependency."""
import json
import math
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID

CONTRACTS = Path(__file__).resolve().parents[3] / 'contracts'


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None or parsed.utcoffset().total_seconds() != 0:
        raise ValueError('Expected a UTC timestamp.')
    return parsed


def validate(name, data):
    schema = json.loads((CONTRACTS / f'{name}.schema.json').read_text())
    def check(value, rule):
        types = rule.get('type', [])
        types = [types] if isinstance(types, str) else types
        matches = {'object': isinstance(value, dict), 'array': isinstance(value, list),
                   'string': isinstance(value, str), 'boolean': type(value) is bool,
                   'integer': type(value) is int, 'number': type(value) in (int, float),
                   'null': value is None}
        if types and not any(matches[t] for t in types):
            raise ValueError('Contract type mismatch.')
        if 'enum' in rule and value not in rule['enum']:
            raise ValueError('Contract enum mismatch.')
        if isinstance(value, dict):
            if not set(rule.get('required', [])) <= value.keys() or len(value) < rule.get('minProperties', 0):
                raise ValueError('Missing contract field.')
            properties = rule.get('properties', {})
            for key, child in value.items():
                extra = rule.get('additionalProperties', {})
                if key not in properties and extra is False:
                    raise ValueError('Unknown contract field.')
                check(child, properties.get(key, extra if isinstance(extra, dict) else {}))
        elif isinstance(value, list):
            if len(value) < rule.get('minItems', 0):
                raise ValueError('Contract array too short.')
            for child in value:
                check(child, rule.get('items', {}))
        elif isinstance(value, str):
            if len(value) < rule.get('minLength', 0) or ('pattern' in rule and not re.fullmatch(rule['pattern'], value)):
                raise ValueError('Invalid contract string.')
            if rule.get('format') == 'date-time':
                timestamp(value)
            elif rule.get('format') == 'uuid':
                UUID(value)
            elif rule.get('format') == 'uri':
                url = urlparse(value)
                if (url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1'))) or not url.hostname or url.username or url.password or url.fragment or url.query:
                    raise ValueError('Expected HTTPS or local HTTP URL.')
        elif type(value) in (int, float):
            if not math.isfinite(value) or value < rule.get('minimum', -math.inf) or value > rule.get('maximum', math.inf):
                raise ValueError('Invalid contract number.')
    check(data, schema)
    if name == 'dispatch':
        ids = [t['id'] for t in data['plan']['topics'] + data['plan']['reserveBank']]
        if len(set(ids)) != len(ids) or len(json.dumps(data).encode()) >= 512 * 1024:
            raise ValueError('Duplicate topic or dispatch too large.')
        if timestamp(data['endAt']) <= timestamp(data['startAt']):
            raise ValueError('The interview must end after it starts.')
        if urlparse(data['endPushUrl']).path != f'/api/internal/interviews/{data["sessionId"]}/end':
            raise ValueError('End push URL must match this session.')
