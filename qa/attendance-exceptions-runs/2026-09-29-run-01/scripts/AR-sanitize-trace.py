#!/usr/bin/env python3
import json
import os
import re
import sys
import zipfile

archive = sys.argv[1]
temporary = archive + '.safe'
blocked_keys = {'snapshot', 'snapshots', 'params', 'text', 'value', 'body', 'headers', 'cookies', 'authorization', 'password'}

def scrub(value):
    if isinstance(value, dict):
        result = {}
        for key, child in value.items():
            if key.lower() in blocked_keys:
                if isinstance(child, dict):
                    result[key] = {}
                elif isinstance(child, list):
                    result[key] = []
                else:
                    result[key] = '[redacted]'
            else:
                result[key] = scrub(child)
        return result
    if isinstance(value, list):
        return [scrub(child) for child in value]
    if isinstance(value, str):
        return re.sub(r'(?<!\d)\d{6,}(?!\d)', '[redacted-id]', value)
    return value

with zipfile.ZipFile(archive, 'r') as source, zipfile.ZipFile(temporary, 'w', zipfile.ZIP_DEFLATED) as target:
    for entry in source.infolist():
        name = entry.filename
        if name == 'trace.network' or name.startswith('resources/') or name.startswith('screenshots/'):
            continue
        content = source.read(name)
        if name == 'trace.trace':
            kept = []
            for line in content.splitlines():
                try:
                    event = json.loads(line)
                    event_type = str(event.get('type', '')).lower()
                    if 'snapshot' in event_type or 'screencast' in event_type or event_type == 'console':
                        continue
                    kept.append(json.dumps(scrub(event), ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
                except Exception:
                    continue
            content = b'\n'.join(kept) + (b'\n' if kept else b'')
        target.writestr(entry, content)
os.replace(temporary, archive)
os.chmod(archive, 0o600)
