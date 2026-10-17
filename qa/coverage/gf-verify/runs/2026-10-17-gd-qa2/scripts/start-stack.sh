#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh" "$TARGET"
for port_num in 3752 4952; do
  if [[ -n "$(lsof -nP -t -iTCP:"$port_num" -sTCP:LISTEN 2>/dev/null || true)" ]]; then echo "QA2 assigned port $port_num is already in use." >&2; exit 1; fi
done
mkdir -p "$RUN_DIR/logs"
PGAPPNAME=qa-gd-qa2-api PORT=3752 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3752.log" 2>&1 & api_pid=$!
QA_APP_PORT=4952 QA_API_PORT=3752 TAJWAL_E2E_WORKTREE="$WORKTREE" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4952.log" 2>&1 & app_pid=$!
printf '%s\n' "$api_pid" > "$SCRIPT_DIR/api-3752.pid"
printf '%s\n' "$app_pid" > "$SCRIPT_DIR/app-4952.pid"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3752/api/health || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4952/ || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api; printf 'STACK PASS database=%s api=3752 app=4952\n' "$TARGET"; exit 0; fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'QA2 API exited; inspect api log.' >&2; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'QA2 app exited; inspect app log.' >&2; exit 1; }
  sleep 1
done
echo 'QA2 stack health timed out.' >&2; exit 1
