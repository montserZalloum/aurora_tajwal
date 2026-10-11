#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
case "$EXPECTED_DB" in
  tajwal_qa_r02c_e20pay|tajwal_qa_r02c_ocstep4c|tajwal_qa_r02c_phosrun|tajwal_qa_r02c_p7smoke) ;;
  *) echo 'DB guard FAILED: clone name is not allowlisted' >&2; exit 1 ;;
esac
mode="${1:-db}"
[[ "$mode" == db || "$mode" == api || "$mode" == app ]] || { echo "DB guard FAILED: unknown mode $mode" >&2; exit 2; }
python3 - "$EXPECTED_DB" <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit, unquote
expected = sys.argv[1]
if os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('DB guard FAILED: expected DB override mismatch')
for name, value in os.environ.items():
    if (name == 'DATABASE_URL' or name.endswith('_DATABASE_URL')) and value.startswith(('postgres://','postgresql://')):
        db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
        if db != expected: raise SystemExit('DB guard FAILED: '+name+' targets another database')
url = urlsplit(os.environ.get('DATABASE_URL',''))
if url.scheme not in ('postgres','postgresql') or unquote(url.path.lstrip('/').split('/',1)[0]) != expected:
    raise SystemExit('DB guard FAILED: DATABASE_URL does not target the clone')
for name, want in (('PGHOST',url.hostname or ''),('PGPORT',str(url.port or 5432)),('PGUSER',unquote(url.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit('DB guard FAILED: '+name+' mismatch')
for name in ('PGDATABASE','POSTGRES_DB'):
    if os.environ.get(name) != expected: raise SystemExit('DB guard FAILED: '+name+' mismatch')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('DB guard FAILED: libpq override present')
PYGUARD
actual="$(psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK' | tr -d '\r' | tail -n 1)"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'DB guard FAILED: connected database mismatch' >&2; exit 1; }
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ "$mode" == api || "$mode" == app ]]; then
  kind="$mode"; port=3560; pidfile="${QA_API_PID_FILE:?}"
  if [[ "$kind" == app ]]; then port=4733; pidfile="${QA_APP_PID_FILE:?}"; fi
  [[ -s "$pidfile" ]] || { echo "DB guard FAILED: $kind pid file missing" >&2; exit 1; }
  pid="$(tr -d '[:space:]' < "$pidfile")"
  [[ "$(port_pids "$port")" == "$pid" ]] || { echo "DB guard FAILED: recorded $kind process does not exclusively own port $port" >&2; exit 1; }
  command="$(ps eww -p "$pid" -o command=)"
  [[ "$command" == *"DATABASE_URL=$DATABASE_URL"* && "$command" == *"TAJWAL_E2E_WORKTREE=$WORKTREE"* ]] || { echo "DB guard FAILED: $kind process does not prove clone URL and worktree" >&2; exit 1; }
  if [[ "$kind" == api ]]; then
    status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3560/api/health || true)"
    [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard FAILED: API health returned $status" >&2; exit 1; }
  else
    headers="$(mktemp)"
    status="$(curl -sS --max-time 8 -D "$headers" -o /dev/null -w '%{http_code}' http://127.0.0.1:4733/api/health || true)"
    if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3560\r?$' "$headers"; then
      rm -f "$headers"
      echo 'DB guard FAILED: app proxy health did not prove API port 3560' >&2
      exit 1
    fi
    rm -f "$headers"
  fi
fi
printf 'DB guard OK: database=%s mode=%s\n' "$EXPECTED_DB" "$mode"
