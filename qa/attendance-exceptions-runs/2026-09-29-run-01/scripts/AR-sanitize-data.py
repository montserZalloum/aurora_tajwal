#!/usr/bin/env python3
"""Remove private contract UUID/ULID tokens from UI evidence text and JSON."""
from pathlib import Path
import json
import re

RUN = Path(__file__).resolve().parents[1]
patterns = [
    (re.compile(r'employment_contract#[A-Za-z0-9_-]+'), 'employment_contract#[redacted-id]'),
    (re.compile(r'\b(?=[0-9a-f]{24,40}\b)(?=[0-9a-f]*[a-f])[0-9a-f]{24,40}\b', re.I), '[redacted-id]'),
    (re.compile(r'\b(?=[0-9A-HJKMNP-TV-Z]{26}\b)(?=[0-9A-HJKMNP-TV-Z]*[A-Z])[0-9A-HJKMNP-TV-Z]{26}\b'), '[redacted-id]'),
]
def scrub(value):
    if isinstance(value, str):
        for pattern, replacement in patterns:
            value = pattern.sub(replacement, value)
        return value
    if isinstance(value, list):
        return [scrub(item) for item in value]
    if isinstance(value, dict):
        return {key: scrub(item) for key, item in value.items()}
    return value

def main():
    target = RUN / 'part1-amend-retest' / 'journey-log.md'
    target.write_text(scrub(target.read_text()))
    target.chmod(0o600)
    for path in (RUN / 'data').glob('AR*-p4-ui.json'):
        value = json.loads(path.read_text())
        path.write_text(json.dumps(scrub(value), ensure_ascii=False, indent=2) + '\n')
        path.chmod(0o600)
    print('sanitized P-4 evidence strings')
if __name__ == '__main__':
    main()
