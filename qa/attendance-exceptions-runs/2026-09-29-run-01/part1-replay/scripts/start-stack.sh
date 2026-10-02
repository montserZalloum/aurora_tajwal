#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-replay"
WT="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1"
PRIVATE_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1"
. "$RUN_DIR/scripts/qa-env.sh"
mkdir -p "$RUN_DIR/data"
umask 077
action="${1:-both}"
[[ "$action" == both || "$action" == api || "$action" == app ]] || { echo 'Usage: start-stack.sh [both|api|app]' >&2; exit 2; }
listener() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
start_api() {
  [[ -z "$(listener 3820)" ]] || { echo 'API start refused: port 3820 is occupied' >&2; exit 3; }
  nohup /bin/zsh -c 'echo $$ > "$1"; cd "$2/api"; exec "$3" --api-start node dist/src/main.js' \
    _ "$RUN_DIR/data/api.pid" "$WT" "$RUN_DIR/scripts/qa-run.sh" \
    >"$PRIVATE_DIR/l2a-api.log" 2>&1 </dev/null &
  disown
}
start_app() {
  [[ -z "$(listener 4993)" ]] || { echo 'App start refused: port 4993 is occupied' >&2; exit 4; }
  nohup /bin/zsh -c 'echo $$ > "$1"; export QA_API_PORT=3820 QA_APP_PORT=4993; exec "$2" node "$3/scripts/serve-app.mjs"' \
    _ "$RUN_DIR/data/app.pid" "$RUN_DIR/scripts/qa-run.sh" "$RUN_DIR" \
    >"$PRIVATE_DIR/l2a-app.log" 2>&1 </dev/null &
  disown
}
if [[ "$action" == both || "$action" == api ]]; then start_api; fi
if [[ "$action" == both || "$action" == app ]]; then start_app; fi
for _ in {1..45}; do
  api_ready=0; app_ready=0
  curl -fsS --max-time 2 http://localhost:3820/api/health >/dev/null 2>&1 && api_ready=1 || true
  curl -fsS --max-time 2 http://localhost:4993/api/health >/dev/null 2>&1 && app_ready=1 || true
  if [[ "$action" == api && $api_ready == 1 ]] || [[ "$action" == app && $app_ready == 1 ]] || [[ "$action" == both && $api_ready == 1 && $app_ready == 1 ]]; then
    "$RUN_DIR/scripts/qa-run.sh" --api --app /usr/bin/true
    exit 0
  fi
  sleep 1
done
echo 'Stack start failed: health did not become ready; inspect private L2a logs' >&2
exit 5
