#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
. "$SCRIPT_DIR/AR00-qa-env.sh"
api=0
app=0
while [[ "${1:-}" == --* ]]; do
  case "$1" in
    --api) api=1 ;;
    --app) app=1 ;;
    *) echo "Usage: AR00-qa-run.sh [--api] [--app] <command...>" >&2; exit 2 ;;
  esac
  shift
done
(( $# > 0 )) || { echo "Usage: AR00-qa-run.sh [--api] [--app] <command...>" >&2; exit 2; }
if (( api && app )); then
  "$SCRIPT_DIR/AR00-guard-db.sh" --api --app
elif (( api )); then
  "$SCRIPT_DIR/AR00-guard-db.sh" --api
elif (( app )); then
  "$SCRIPT_DIR/AR00-guard-db.sh" --app
else
  "$SCRIPT_DIR/AR00-guard-db.sh"
fi
exec "$@"
