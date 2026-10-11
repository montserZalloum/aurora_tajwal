#!/usr/bin/env bash
# Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
set -euo pipefail
EXPECTED_DB="${QA_EXPECTED_DB:-}"
[[ "$EXPECTED_DB" == "tajwal_qa_pfr_a" || "$EXPECTED_DB" == "tajwal_qa_pfr_b" ]] || { echo "DB guard FAILED: target is not an allowlisted pfr clone" >&2; exit 1; }
mode="${1:-db}"
python3 - "$EXPECTED_DB" "$mode" <<'PYGUARD'
import os, subprocess, sys
from urllib.parse import urlsplit, unquote
expected, mode=sys.argv[1:]
if os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected: raise SystemExit('DB guard FAILED: expected database override mismatch')
url=os.environ.get('DATABASE_URL','')
p=urlsplit(url)
if p.scheme not in ('postgres','postgresql') or unquote(p.path.lstrip('/').split('/',1)[0]) != expected: raise SystemExit('DB guard FAILED: DATABASE_URL does not target the clone')
for name,value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')) and unquote(urlsplit(value).path.lstrip('/').split('/',1)[0]) != expected:
            raise SystemExit('DB guard FAILED: '+name+' targets another database')
for name,want in (('PGHOST',p.hostname or ''),('PGPORT',str(p.port or 5432)),('PGUSER',unquote(p.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit('DB guard FAILED: '+name+' mismatch')
for name in ('PGDATABASE','POSTGRES_DB'):
    if os.environ.get(name) != expected: raise SystemExit('DB guard FAILED: '+name+' mismatch')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')): raise SystemExit('DB guard FAILED: libpq override present')
r=subprocess.run(['psql',url,'-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c','BEGIN READ ONLY; SELECT current_database(); ROLLBACK'],capture_output=True,text=True)
if r.returncode: raise SystemExit('DB guard FAILED: read-only connection failed')
if r.stdout.strip().splitlines()[-1:] != [expected]: raise SystemExit('DB guard FAILED: connected database mismatch')
if mode in ('api','app'):
    port='3520' if mode=='api' else '4693'
    pidfile=os.environ.get('QA_API_PID_FILE' if mode=='api' else 'QA_APP_PID_FILE','')
    try: pid=open(pidfile).read().strip()
    except OSError: raise SystemExit('DB guard FAILED: '+mode+' pid file missing')
    listeners=subprocess.run(['lsof','-nP','-t','-iTCP:'+port,'-sTCP:LISTEN'],capture_output=True,text=True).stdout.split()
    if listeners != [pid]: raise SystemExit('DB guard FAILED: recorded '+mode+' pid does not exclusively own port '+port)
    command=subprocess.run(['ps','eww','-p',pid,'-o','command='],capture_output=True,text=True).stdout
    if 'DATABASE_URL='+url not in command or 'TAJWAL_E2E_WORKTREE='+os.environ.get('WORKTREE','') not in command:
        raise SystemExit('DB guard FAILED: '+mode+' process does not prove clone URL and worktree')
print('DB guard OK: database='+expected+' mode='+mode)
PYGUARD
