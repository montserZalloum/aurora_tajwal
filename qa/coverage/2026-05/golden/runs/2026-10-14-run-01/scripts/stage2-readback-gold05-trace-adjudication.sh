#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gold05_202605_snap_computed_r2

# Read only the sealed sequence-2 snapshot. The API and app stay stopped.
psql "$DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --quiet \
  > "$RUN_DIR/sql/stage2-gold05-trace-adjudication.json" <<'SQL'
BEGIN TRANSACTION READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'payroll_run_id', '01M4XZB7E8MAES9Y9RVBNH0YRA',
  'taxable_base_definitions', COALESCE((
    SELECT json_agg(to_jsonb(d) ORDER BY d.valid_from)
    FROM taxable_base_definition d
    WHERE d.legal_entity_id = default_legal_entity_id()
  ), '[]'::json),
  'traces', COALESCE((
    SELECT json_agg(json_build_object(
      'alias', p.master_job_number,
      'line_type', pl.line_type,
      'line_amount', pl.exact_amount::text,
      'line_unit_rate', pl.unit_rate::text,
      'line_quantity_seconds', pl.quantity_seconds,
      'trace_id', t.id,
      'subject_ref', t.subject_ref,
      'produced_value', t.produced_value,
      'steps', t.steps
    ) ORDER BY p.master_job_number, pl.line_type)
    FROM payslip_line pl
    JOIN payslip ps ON ps.id = pl.payslip_id
    JOIN person p ON p.id = ps.person_id
    LEFT JOIN resolution_trace t ON t.id = pl.trace_id
    WHERE ps.payroll_run_id = '01M4XZB7E8MAES9Y9RVBNH0YRA'
      AND p.master_job_number IN ('90000','90001','90003','90004','90005','90007','90008','90010','90011','90012','90013')
      AND pl.line_type IN ('income_tax','rest_day_work','overtime','basic')
  ), '[]'::json)
)::text;
COMMIT;
SQL

python3 - "$RUN_DIR/sql/stage2-gold05-trace-adjudication.json" <<'PY'
import json
import sys
from pathlib import Path

readback = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
if readback.get("database") != "tajwal_qa_gold05_202605_snap_computed_r2":
    raise SystemExit("Refused: trace readback did not come from _snap_computed_r2.")
traces = readback.get("traces", [])
if not traces or not any(row.get("alias") == "90004" and row.get("line_type") == "income_tax" for row in traces):
    raise SystemExit("Refused: expected D05 income-tax resolution trace is missing.")
if not any(row.get("alias") == "90010" and row.get("line_type") == "rest_day_work" for row in traces):
    raise SystemExit("Refused: expected D11 rest-day resolution trace is missing.")
print(json.dumps({"database": readback["database"], "trace_rows": len(traces), "taxable_base_definitions": len(readback.get("taxable_base_definitions", []))}))
PY
