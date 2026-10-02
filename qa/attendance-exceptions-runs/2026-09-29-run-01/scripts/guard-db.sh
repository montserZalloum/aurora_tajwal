#!/usr/bin/env bash
set -euo pipefail

EXPECTED=tajwal_qa_att_r01
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
if [[ "${QA_EXPECTED_DB:-}" != "$EXPECTED" ]]; then
  echo "DB guard FAILED: QA_EXPECTED_DB must be $EXPECTED" >&2; exit 1
fi

python3 - <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit
expected = 'tajwal_qa_att_r01'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        db = urlsplit(value).path.lstrip('/').split('/', 1)[0].split('?', 1)[0]
        if db != expected:
            print(f'DB guard FAILED: {name} targets database {db or "<empty>"}; expected {expected}', file=sys.stderr)
            sys.exit(1)
if not any(name == 'DATABASE_URL' and value.startswith(('postgres://', 'postgresql://')) for name, value in os.environ.items()):
    print('DB guard FAILED: DATABASE_URL is missing or invalid', file=sys.stderr); sys.exit(1)
PYGUARD

if [[ "${QA_API_PORT:-}" != 3700 || "${QA_APP_PORT:-}" != 4873 ]]; then
  echo 'DB guard FAILED: QP-1 ports must be API 3700 and app 4873' >&2; exit 1
fi

tmp_out="$(mktemp)"; tmp_err="$(mktemp)"
trap 'rm -f "$tmp_out" "$tmp_err"' EXIT
if psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'select current_database()' >"$tmp_out" 2>"$tmp_err"; then
  actual="$(tr -d '\r\n' <"$tmp_out")"
  if [[ "$actual" != "$EXPECTED" ]]; then echo "DB guard FAILED: connected database is $actual" >&2; exit 1; fi
elif ! rg -qi 'database .* does not exist' "$tmp_err"; then
  echo 'DB guard FAILED: cannot verify the isolated database connection' >&2; exit 1
fi

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
api_flag=0; app_flag=0
for arg in "$@"; do
  case "$arg" in --api) api_flag=1 ;; --app) app_flag=1 ;; *) echo 'DB guard FAILED: unknown option' >&2; exit 1 ;; esac
done

if (( api_flag )); then
  pid_file="$RUN_DIR/data/api.pid"
  [[ -s "$pid_file" ]] || { echo 'DB guard FAILED: API PID file is missing' >&2; exit 1; }
  api_pid="$(tr -d '[:space:]' <"$pid_file")"
  [[ "$(port_pids 3700)" == "$api_pid" ]] || { echo 'DB guard FAILED: API PID/port 3700 mismatch' >&2; exit 1; }
  if printf '%s\n' "$(port_pids 3000)" | rg -qx "$api_pid"; then echo 'DB guard FAILED: QP-1 API also owns port 3000' >&2; exit 1; fi
  conns="$(psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "select count(*) from pg_stat_activity where datname='$EXPECTED' and application_name='qa-api-3700'")"
  if [[ ! "$conns" =~ ^[1-9][0-9]*$ ]]; then
    python3 - "$api_pid" "$EXPECTED" <<'PYAPI' || { echo 'DB guard FAILED: API DB selection was not proven' >&2; exit 1; }
import re, subprocess, sys
from urllib.parse import urlsplit
pid, expected = sys.argv[1:]
r = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
blob = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', blob)
port = re.search(r'(?:^|\s)PORT=3700(?:\s|$)', blob)
app = re.search(r'(?:^|\s)PGAPPNAME=qa-api-3700(?:\s|$)', blob)
if not (r.returncode == 0 and m and port and app and urlsplit(m.group(1)).path.lstrip('/') == expected): sys.exit(1)
PYAPI
  fi
fi

if (( app_flag )); then
  pid_file="$RUN_DIR/data/app.pid"
  [[ -s "$pid_file" ]] || { echo 'DB guard FAILED: app PID file is missing' >&2; exit 1; }
  app_pid="$(tr -d '[:space:]' <"$pid_file")"
  [[ "$(port_pids 4873)" == "$app_pid" ]] || { echo 'DB guard FAILED: app PID/port 4873 mismatch' >&2; exit 1; }
  headers="$(mktemp)"; body="$(mktemp)"
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://localhost:4873/api/health || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3700\r?$' "$headers"; then
    rm -f "$headers" "$body"; echo 'DB guard FAILED: proxied health does not identify API 3700' >&2; exit 1
  fi
  rm -f "$headers" "$body"
fi

printf 'DB guard OK: database=%s API_PORT=3700 APP_PORT=4873\n' "$EXPECTED"
