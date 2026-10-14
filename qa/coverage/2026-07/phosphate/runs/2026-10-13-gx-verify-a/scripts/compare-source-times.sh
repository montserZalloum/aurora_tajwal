#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
QUERY="SELECT (SELECT count(*) FROM punch_event), md5(coalesce((SELECT string_agg(id || '|' || to_char(punched_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US'), E'\\n' ORDER BY id) FROM punch_event),'')), (SELECT count(*) FROM punch_pair), md5(coalesce((SELECT string_agg(id || '|' || to_char(in_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US') || '|' || to_char(out_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US') || '|' || duration_seconds::text, E'\\n' ORDER BY id) FROM punch_pair),''))"
read_state(){
  . "$SCRIPT_DIR/qa-env.sh" "$1"
  rtk proxy psql "$DATABASE_URL" -X -q -A -t -F '|' -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; $QUERY; ROLLBACK"
}
MAIN_STATE="$(read_state tajwal_qa_gx_a)"
IMPORTED_STATE="$(read_state tajwal_qa_gx_a_snap_imported)"
[[ "$MAIN_STATE" == "$IMPORTED_STATE" ]] || { echo 'Source punch/pair time comparison failed.' >&2; exit 1; }
rtk proxy python3 -c 'import sys; p=sys.argv[1].split("|"); print("{\"punchRows\":%d,\"punchTimesMatchImported\":true,\"pairRows\":%d,\"pairTimesMatchImported\":true}"%(int(p[0]),int(p[2])))' "$MAIN_STATE"
cd "$WORKTREE"
