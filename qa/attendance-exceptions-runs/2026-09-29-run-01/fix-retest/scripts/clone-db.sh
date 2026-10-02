#!/usr/bin/env bash
set -euo pipefail
SOURCE=${1:?usage: clone-db.sh <source> <target>}
TARGET=${2:?}
case "$SOURCE:$TARGET" in
  tajwal_qa_att_r01:tajwal_qa_qp1rt_att|tajwal_qa_e2elib_pay:tajwal_qa_qp1rt_pay) ;;
  *) echo 'Refusing unexpected clone source/target' >&2; exit 1;;
esac
set -a
source /Users/montaser/projects/corex-customers/tajwal/.env
set +a
admin_url=$(python3 -c 'import os; from urllib.parse import urlsplit,urlunsplit; p=urlsplit(os.environ["DATABASE_URL"]); print(urlunsplit((p.scheme,p.netloc,"/postgres",p.query,p.fragment)))')
connections=$(psql "$admin_url" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$SOURCE'")
[[ "$connections" == 0 ]] || { echo "Clone refused: $SOURCE has $connections open connection(s)" >&2; exit 1; }
exists=$(psql "$admin_url" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='$TARGET'")
[[ "$exists" == 0 ]] || { echo "Clone refused: target $TARGET already exists" >&2; exit 1; }
psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TARGET TEMPLATE $SOURCE"
printf 'CREATE DATABASE %s TEMPLATE %s: completed\n' "$TARGET" "$SOURCE"
