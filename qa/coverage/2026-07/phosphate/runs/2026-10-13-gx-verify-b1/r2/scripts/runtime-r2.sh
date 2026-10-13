#!/usr/bin/env bash
set -euo pipefail

R2_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
R2_DIR="$(cd -- "$R2_SCRIPT_DIR/.." && pwd)"
R2_PARENT_RUN_DIR="$(cd -- "$R2_DIR/.." && pwd)"
. "$R2_SCRIPT_DIR/qa-env-r2.sh" "${R2_DB:-tajwal_qa_gx_b1r2}"

MODE="${1:-guard}"
case "$MODE" in
  guard) bash "$R2_SCRIPT_DIR/guard-db-r2.sh" readonly ;;
  api|app) bash "$R2_SCRIPT_DIR/guard-db-r2.sh" start ;;
  stop) bash "$R2_SCRIPT_DIR/guard-db-r2.sh" stop ;;
  *) echo 'R2 runtime: mode must be guard, api, app, or stop.' >&2; exit 2 ;;
esac

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }

check_db() {
  local actual
  actual="$(PGAPPNAME=qa-gx-b1r2-runtime-guard rtk proxy psql -d "$R2_DB" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK' | tr -d '\r' | tail -n 1)"
  [[ "$actual" == "$R2_DB" ]] || { echo 'R2 runtime refused: the live connection did not resolve to the guarded DB.' >&2; exit 1; }
}

check_process() {
  local kind="$1" listen_port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || { echo "R2 runtime refused: $kind PID file is missing." >&2; return 1; }
  local pid listener
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "R2 runtime refused: $kind PID file is invalid." >&2; return 1; }
  listener="$(port_pids "$listen_port")"
  [[ "$listener" == "$pid" ]] || { echo "R2 runtime refused: $kind PID does not exclusively own port $listen_port." >&2; return 1; }
  python3 - "$pid" "$listen_port" "$kind" "$R2_DB" "$R2_WORKTREE" "$R2_DIR" "$R2_PARENT_RUN_DIR" <<'PYPROC'
import re, subprocess, sys
from urllib.parse import unquote, urlsplit

pid, port, kind, expected_db, worktree, r2_dir, parent_run_dir = sys.argv[1:]
r = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
s = r.stdout
if r.returncode:
    raise SystemExit('R2 runtime refused: the PID no longer exists.')
work_ok = f'TAJWAL_E2E_WORKTREE={worktree}' in s
run_ok = f'TAJWAL_E2E_RUN_DIR={r2_dir}' in s
if kind == 'api':
    match = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', s)
    db_ok = bool(match and unquote(urlsplit(match.group(1)).path.lstrip('/').split('/', 1)[0]) == expected_db)
    port_ok = bool(re.search(r'(?:^|\s)PORT=' + re.escape(port) + r'(?:\s|$)', s))
    path_ok = f'{worktree}/api/dist/src/main.js' in s
    expected_markers = [f'QA_EXPECTED_DB={expected_db}', f'TAJWAL_E2E_EXPECTED_DB={expected_db}', 'PGAPPNAME=qa-gx-b1r2-api']
    if not db_ok or not port_ok or not path_ok or not work_ok or not run_ok or any(x not in s for x in expected_markers):
        raise SystemExit('R2 runtime refused: API process environment does not prove DB/worktree/port ownership.')
else:
    port_ok = bool(re.search(r'(?:^|\s)QA_APP_PORT=' + re.escape(port) + r'(?:\s|$)', s))
    api_ok = 'QA_API_PORT=3621' in s
    path_ok = f'{parent_run_dir}/scripts/serve-app.mjs' in s
    if not port_ok or not api_ok or not path_ok or not work_ok or not run_ok:
        raise SystemExit('R2 runtime refused: app process environment does not prove worktree/port ownership.')
PYPROC
}

clear_stale_pid_file() {
  local kind="$1" listen_port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || return 0
  local pid
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "R2 start refused: invalid $kind PID file." >&2; return 1; }
  if kill -0 "$pid" 2>/dev/null; then
    check_process "$kind" "$listen_port" "$pid_file"
    echo "R2 start refused: the owned $kind process is already running." >&2
    return 1
  fi
  [[ -z "$(port_pids "$listen_port")" ]] || { echo "R2 start refused: unowned listener on port $listen_port." >&2; return 1; }
  rm -f "$pid_file"
}

check_live_stack() {
  check_db
  check_process api 3621 "$R2_API_PID_FILE"
  check_process app 4621 "$R2_APP_PID_FILE"
  local api_status app_status headers body
  api_status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3621/api/health || true)"
  [[ "$api_status" =~ ^2[0-9][0-9]$ ]] || { echo "R2 runtime refused: API health returned $api_status." >&2; exit 1; }
  headers="$(mktemp)"; body="$(mktemp)"
  app_status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://127.0.0.1:4621/api/health || true)"
  if [[ ! "$app_status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3621\r?$' "$headers"; then
    rm -f "$headers" "$body"
    echo 'R2 runtime refused: app health did not proxy to API port 3621.' >&2
    exit 1
  fi
  rm -f "$headers" "$body"
}

stop_one() {
  local kind="$1" listen_port="$2" pid_file="$3"
  local pid listener
  if [[ ! -s "$pid_file" ]]; then
    [[ -z "$(port_pids "$listen_port")" ]] || { echo "R2 stop refused: unowned listener on port $listen_port." >&2; return 1; }
    return 0
  fi
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "R2 stop refused: invalid $kind PID file." >&2; return 1; }
  if ! kill -0 "$pid" 2>/dev/null; then
    [[ -z "$(port_pids "$listen_port")" ]] || { echo "R2 stop refused: port $listen_port has a listener but its PID is not live." >&2; return 1; }
    rm -f "$pid_file"
    return 0
  fi
  check_process "$kind" "$listen_port" "$pid_file"
  kill -TERM "$pid"
  for _ in $(seq 1 30); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then
    # Recheck exact PID, listener, command, database and worktree immediately
    # before SIGKILL so a reused PID or a replacement listener is never killed.
    check_process "$kind" "$listen_port" "$pid_file"
    kill -KILL "$pid"
  fi
  for _ in $(seq 1 5); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "R2 stop refused: owned $kind process did not exit." >&2
    return 1
  fi
  [[ -z "$(port_pids "$listen_port")" ]] || { echo "R2 stop refused: port $listen_port was claimed after shutdown." >&2; return 1; }
  rm -f "$pid_file"
}

case "$MODE" in
  guard)
    check_live_stack
    echo 'R2 stack guard passed: exact database, worktree, process PIDs, and ports verified.'
    ;;
  api)
    check_db
    [[ -z "$(port_pids 3621)" ]] || { echo 'R2 API start refused: port 3621 already has a listener.' >&2; exit 1; }
    clear_stale_pid_file api 3621 "$R2_API_PID_FILE"
    umask 077
    mkdir -p "$R2_DIR/logs" "$R2_DIR/runtime"
    cd "$R2_WORKTREE"
    rtk proxy pnpm -C api build >"$R2_DIR/logs/api-build.log" 2>&1
    export PGAPPNAME=qa-gx-b1r2-api PORT=3621 QA_API_PORT=3621 QA_APP_PORT=4621
    export QA_EXPECTED_DB="$R2_DB" TAJWAL_E2E_EXPECTED_DB="$R2_DB"
    export TAJWAL_E2E_WORKTREE="$R2_WORKTREE" TAJWAL_E2E_RUN_DIR="$R2_DIR"
    printf '%s\n' "$$" > "$R2_API_PID_FILE"
    exec node "$R2_WORKTREE/api/dist/src/main.js" >"$R2_DIR/logs/api-3621.log" 2>&1
    ;;
  app)
    check_process api 3621 "$R2_API_PID_FILE"
    local_api_status="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:3621/api/health || true)"
    [[ "$local_api_status" =~ ^2[0-9][0-9]$ ]] || { echo "R2 app start refused: guarded API health returned $local_api_status." >&2; exit 1; }
    [[ -z "$(port_pids 4621)" ]] || { echo 'R2 app start refused: port 4621 already has a listener.' >&2; exit 1; }
    clear_stale_pid_file app 4621 "$R2_APP_PID_FILE"
    umask 077
    mkdir -p "$R2_DIR/logs" "$R2_DIR/runtime"
    cd "$R2_WORKTREE"
    rtk proxy pnpm -C app exec vite build >"$R2_DIR/logs/app-build.log" 2>&1
    export TAJWAL_E2E_WORKTREE="$R2_WORKTREE" TAJWAL_E2E_RUN_DIR="$R2_DIR"
    export QA_API_PORT=3621 QA_APP_PORT=4621
    printf '%s\n' "$$" > "$R2_APP_PID_FILE"
    exec node "$R2_PARENT_RUN_DIR/scripts/serve-app.mjs" >"$R2_DIR/logs/app-4621.log" 2>&1
    ;;
  stop)
    stop_one app 4621 "$R2_APP_PID_FILE"
    stop_one api 3621 "$R2_API_PID_FILE"
    [[ -z "$(port_pids 3621)" && -z "$(port_pids 4621)" ]] || { echo 'R2 stop refused: lane port remains occupied.' >&2; exit 1; }
    echo 'Stopped owned R2 stack; ports 3621 and 4621 are clear.'
    ;;
esac
