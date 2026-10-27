#!/usr/bin/env bash
# Shared isolated presentation stack. All databases are validated and addressed by
# exact name; the immutable base and per-walk working DB must differ.
# Settings: WALK_API_PORT, WALK_APP_PORT, WALK_BASE_DB, WALK_WORK_DB.
# Commands: bootstrap | reset | start | stop | present [runner flags].
set -euo pipefail

ENGINE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(git -C "$ENGINE_DIR" rev-parse --show-toplevel)"
WALK_DIR="${TAJWAL_WALK_DIR:?Set TAJWAL_WALK_DIR via walks/present.sh}"
[[ "$WALK_DIR" == "$WORKTREE/tools/e2e/walks/"* && -f "$WALK_DIR/walk.ts" ]] || { echo 'Invalid walk directory' >&2; exit 1; }
SLUG="$(printf '%s' "${WALK_DIR#"$WORKTREE/tools/e2e/walks/"}" | tr '/-' '__')"
[[ "$SLUG" =~ ^[a-z0-9_]+$ ]] || { echo 'Invalid walk slug' >&2; exit 1; }
# Nearest client/month defaults; explicit environment settings still win.
config_dir="$WALK_DIR"
while [[ "$config_dir" == "$WORKTREE/tools/e2e/walks/"* ]]; do
  if [[ -f "$config_dir/stack.env" ]]; then . "$config_dir/stack.env"; break; fi
  config_dir="$(dirname "$config_dir")"
done
BASE_DB="${WALK_BASE_DB:-tajwal_qa_manual_wadi_base}"
WORK_DB="${WALK_WORK_DB:-tajwal_qa_walk_$SLUG}"
API_PORT="${WALK_API_PORT:-3640}"
APP_PORT="${WALK_APP_PORT:-4813}"
for db in "$BASE_DB" "$WORK_DB"; do
  [[ "$db" =~ ^tajwal_qa_[a-z0-9_]+$ && ${#db} -le 63 ]] || { echo "Refusing database $db" >&2; exit 1; }
done
[[ "$WORK_DB" =~ ^tajwal_qa_walk_[a-z0-9_]+$ && "$WORK_DB" != *_base ]] || { echo 'Working DB must be a tajwal_qa_walk_* name, never a base' >&2; exit 1; }
[[ "$BASE_DB" != "$WORK_DB" ]] || { echo 'Working DB must differ from base' >&2; exit 1; }
for port in "$API_PORT" "$APP_PORT"; do [[ "$port" =~ ^[0-9]+$ && "$port" -ge 1024 && "$port" -le 65535 ]] || exit 1; done
[[ "$API_PORT" != "$APP_PORT" ]] || exit 1
export WALK_WORK_DB="$WORK_DB" TAJWAL_WALK_DIR="$WALK_DIR"
ARTIFACT_NAME="${WALK_ARTIFACT_NAME:-$SLUG}"
[[ "$ARTIFACT_NAME" =~ ^[a-z0-9_-]+$ ]] || { echo 'Invalid walk artifact name' >&2; exit 1; }
RUN_DIR="$WORKTREE/.e2e-artifacts/walks/$ARTIFACT_NAME"
OBJECT_DIR="$WORKTREE/.data/objects-walk-$SLUG"
PID_DIR="$WORKTREE/.e2e-artifacts/walks/ports-$API_PORT-$APP_PORT/pids"
mkdir -p "$RUN_DIR/logs" "$PID_DIR"

# Load the root .env, then point every PostgreSQL URL at the requested database.
use_db() {
  local target="$1"
  [[ -r "$WORKTREE/.env" ]] || { echo "Missing $WORKTREE/.env" >&2; exit 1; }
  set -a; . "$WORKTREE/.env"; set +a
  export WALK_WORK_DB="$WORK_DB" TAJWAL_WALK_DIR="$WALK_DIR"
  [[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'SEED_DEFAULT_PASSWORD is missing from .env' >&2; exit 1; }
  eval "$(TARGET_DB="$target" python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, urlunsplit, unquote
target = os.environ['TARGET_DB']
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print(f'export {name}=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + target, p.query, p.fragment))))
p = urlsplit(os.environ['DATABASE_URL'])
for key, value in {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}.items():
    print(f'export {key}=' + shlex.quote(value))
PY
)"
  unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
  export PGDATABASE="$target" QA_EXPECTED_DB="$target" TAJWAL_E2E_EXPECTED_DB="$target"
  unset POSTGRES_DB || true
  export PORT="$API_PORT" QA_API_PORT="$API_PORT" QA_APP_PORT="$APP_PORT"
  export TAJWAL_E2E_API_PORT="$API_PORT" TAJWAL_E2E_APP_PORT="$APP_PORT" TAJWAL_E2E_WORKTREE="$WORKTREE"
  export TAJWAL_E2E_RUN_DIR="$RUN_DIR" TAJWAL_OBJECT_ROOT="$OBJECT_DIR" TZ=Asia/Amman
}

db_exists() { [[ "$(PGDATABASE=postgres psql -X -q -A -t -c "SELECT count(*) FROM pg_database WHERE datname='$1'")" == 1 ]]; }
port_busy() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

bootstrap() {
  use_db "$BASE_DB"
  if db_exists "$BASE_DB"; then echo "$BASE_DB already exists; nothing to do."; return; fi
  PGDATABASE=postgres createdb --template=template0 "$BASE_DB"
  pnpm -C "$WORKTREE/packages/contracts" build >"$RUN_DIR/logs/contracts-build.log" 2>&1
  pnpm -C "$WORKTREE/packages/seed-data" build >"$RUN_DIR/logs/seed-data-build.log" 2>&1
  pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate.log" 2>&1
  pnpm -C "$WORKTREE/tools/e2e" exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$ENGINE_DIR/seed-base.ts"
  echo "Bootstrapped $BASE_DB."
}

stop() {
  for name in api app; do
    local file="$PID_DIR/$name.pid"
    if [[ -f "$file" ]]; then kill "$(cat "$file")" 2>/dev/null || true; rm -f "$file"; fi
  done
  for _ in $(seq 1 20); do port_busy "$API_PORT" || port_busy "$APP_PORT" || return 0; sleep 0.5; done
  # Anything still listening (an older stack, another walk's leftovers) is freed too:
  # these ports belong to the presentation stack. TERM first, then KILL.
  local sig pids pid
  for sig in TERM KILL; do
    pids="$(lsof -nP -t -iTCP:"$API_PORT" -iTCP:"$APP_PORT" -sTCP:LISTEN 2>/dev/null | sort -u || true)"
    [[ -n "$pids" ]] || return 0
    for pid in $pids; do
      echo "Freeing port $API_PORT/$APP_PORT: SIG$sig $pid $(ps -o command= -p "$pid" 2>/dev/null || true)" >&2
      kill -"$sig" "$pid" 2>/dev/null || true
    done
    for _ in $(seq 1 20); do port_busy "$API_PORT" || port_busy "$APP_PORT" || return 0; sleep 0.5; done
  done
  echo "Ports $API_PORT/$APP_PORT are still in use after SIGKILL." >&2
  exit 1
}

reset() {
  stop
  use_db "$WORK_DB"
  db_exists "$BASE_DB" || { echo "Run '$0 bootstrap' first." >&2; exit 1; }
  if db_exists "$WORK_DB"; then PGDATABASE=postgres dropdb "$WORK_DB"; fi
  PGDATABASE=postgres createdb --template="$BASE_DB" "$WORK_DB"
  rm -rf "$OBJECT_DIR"
  find "$RUN_DIR" -maxdepth 1 -type f -delete
  rm -rf "$RUN_DIR/screenshots" "$RUN_DIR/sql"
  echo "Reset $WORK_DB from $BASE_DB."
}

start() {
  use_db "$WORK_DB"
  db_exists "$WORK_DB" || { echo "Run '$0 reset' first." >&2; exit 1; }
  if port_busy "$API_PORT" || port_busy "$APP_PORT"; then echo "Port $API_PORT or $APP_PORT is busy." >&2; exit 1; fi
  if [[ "${SKIP_BUILD:-0}" != 1 ]]; then
    pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
    pnpm -C "$WORKTREE/app" exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
  fi
  PGAPPNAME=presentation-walk-api nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api.log" 2>&1 &
  echo $! >"$PID_DIR/api.pid"
  nohup node "$ENGINE_DIR/serve-app.mjs" >"$RUN_DIR/logs/app.log" 2>&1 &
  echo $! >"$PID_DIR/app.pid"
  for _ in $(seq 1 90); do
    if curl -fs --max-time 2 -o /dev/null "http://127.0.0.1:$APP_PORT/api/health"; then
      echo "Stack up: app http://localhost:$APP_PORT  (API :$API_PORT, DB $WORK_DB)"; return
    fi
    sleep 1
  done
  echo "Stack did not become healthy; see $RUN_DIR/logs/api.log" >&2
  stop; exit 1
}

present() {
  local lock="$PID_DIR/presentation.lock"
  if ! mkdir "$lock" 2>/dev/null; then
    local holder="$(cat "$lock/pid" 2>/dev/null || true)"
    if [[ "$holder" =~ ^[0-9]+$ ]] && kill -0 "$holder" 2>/dev/null; then
      echo "Another presentation (PID $holder) owns ports $API_PORT/$APP_PORT." >&2; exit 1
    fi
    rm -f "$lock/pid"; rmdir "$lock"; mkdir "$lock"
  fi
  echo $$ > "$lock/pid"
  trap 'rm -f "$PID_DIR/presentation.lock/pid"; rmdir "$PID_DIR/presentation.lock" 2>/dev/null || true' EXIT
  # Every show starts from the clean base world; --from fast-forwards on top of it.
  reset
  start
  use_db "$WORK_DB"
  pnpm -C "$WORKTREE/tools/e2e" exec tsx "$ENGINE_DIR/run.ts" "$@"
}

case "${1:-}" in
  bootstrap) bootstrap ;;
  reset) reset ;;
  start) start ;;
  stop) stop ;;
  present) shift; present "$@" ;;
  *) sed -n '2,12p' "$0"; exit 1 ;;
esac
