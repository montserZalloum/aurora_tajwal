#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke"
GUARD="$RUN_DIR/scripts/guard-db.sh"
tmp="$RUN_DIR/scripts/.guard-proof"
rm -rf "$tmp"
mkdir -p "$tmp/bin"
cat > "$tmp/bin/psql" <<'PSQL'
#!/usr/bin/env bash
printf 'called\n' >> "$QA_GUARD_PSQL_MARKER"
exit 99
PSQL
chmod +x "$tmp/bin/psql"
export QA_GUARD_PSQL_MARKER="$tmp/psql-called"
: > "$tmp/output.txt"
for bad_db in tajwal_dev tajwal_fresh; do
  set +e
  PATH="$tmp/bin:$PATH" DATABASE_URL="postgresql://guard-proof:guard-proof@127.0.0.1:5433/$bad_db" QA_EXPECTED_DB=tajwal_qa_e2e_qp8s TAJWAL_E2E_EXPECTED_DB=tajwal_qa_e2e_qp8s PGDATABASE=tajwal_qa_e2e_qp8s POSTGRES_DB=tajwal_qa_e2e_qp8s "$GUARD" >> "$tmp/output.txt" 2>&1
  rc=$?
  set -e
  if [[ $rc -eq 0 || -e "$QA_GUARD_PSQL_MARKER" ]]; then
    echo "guard proof FAILED for $bad_db: rc=$rc psql_invoked=$([[ -e "$QA_GUARD_PSQL_MARKER" ]] && echo yes || echo no)" >&2
    exit 1
  fi
  printf 'target=%s refused_exit_code=%s psql_invoked=false connection_made=false\n' "$bad_db" "$rc" >> "$tmp/output.txt"
done
cp "$tmp/output.txt" "$RUN_DIR/data/guard-proof.txt"
cat "$RUN_DIR/data/guard-proof.txt"
rm -rf "$tmp"
