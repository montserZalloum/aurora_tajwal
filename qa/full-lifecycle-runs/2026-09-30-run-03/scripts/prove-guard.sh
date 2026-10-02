#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
GUARD="$RUN_DIR/scripts/guard-db.sh"
tmp="$RUN_DIR/scripts/.guard-proof"
rm -rf "$tmp"
mkdir -p "$tmp/bin"
cat > "$tmp/bin/psql" <<'PSQL'
#!/usr/bin/env bash
printf 'called\n' > "$QA_GUARD_PSQL_MARKER"
exit 99
PSQL
chmod +x "$tmp/bin/psql"
export QA_GUARD_PSQL_MARKER="$tmp/psql-called"
set +e
PATH="$tmp/bin:$PATH" DATABASE_URL='postgresql://guard-proof:guard-proof@127.0.0.1:5433/tajwal_dev' QA_EXPECTED_DB=tajwal_qa_e2e_r03 TAJWAL_E2E_EXPECTED_DB=tajwal_qa_e2e_r03 PGDATABASE=tajwal_qa_e2e_r03 POSTGRES_DB=tajwal_qa_e2e_r03 "$GUARD" > "$tmp/output.txt" 2>&1
rc=$?
set -e
cat "$tmp/output.txt"
if [[ $rc -eq 0 || -e "$QA_GUARD_PSQL_MARKER" ]]; then
  echo "guard proof FAILED: rc=$rc psql_invoked=$([[ -e "$QA_GUARD_PSQL_MARKER" ]] && echo yes || echo no)" >&2
  exit 1
fi
printf 'refused_exit_code=%s\npsql_invoked=false\nconnection_made=false\n' "$rc" >> "$tmp/output.txt"
cp "$tmp/output.txt" "$RUN_DIR/data/guard-proof.txt"
cat "$RUN_DIR/data/guard-proof.txt"
rm -rf "$tmp"
