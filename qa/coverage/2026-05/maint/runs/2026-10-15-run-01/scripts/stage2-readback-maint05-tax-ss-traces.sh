#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SNAPSHOT='tajwal_qa_maint05_202605_snap_computed_r2'
. "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"

psql "$DATABASE_URL" --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --quiet \
  > "$RUN_DIR/sql/stage2-maint05-tax-ss-readback.json" <<'SQL'
BEGIN TRANSACTION READ ONLY;
WITH sequence2 AS (
  SELECT r.id
  FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-05' AND d.id='01M4Z3E5KEMSQCFGQ36JEB1ESX' AND r.sequence=2
)
SELECT json_build_object(
  'database', current_database(),
  'payroll_run_id', (SELECT id FROM sequence2),
  'taxable_base_definitions', COALESCE((
    SELECT json_agg(to_jsonb(d) ORDER BY d.valid_from)
    FROM taxable_base_definition d
    WHERE d.legal_entity_id=default_legal_entity_id()
      AND d.valid_from<=DATE '2026-05-31' AND (d.valid_to IS NULL OR d.valid_to>=DATE '2026-05-01')
  ), '[]'::json),
  'p7_and_tax_lines', COALESCE((
    SELECT json_agg(json_build_object(
      'job_number',p.master_job_number,
      'line_type',pl.line_type,
      'line_amount',pl.amount::text,
      'exact_amount',pl.exact_amount::text,
      'adjustment_status',pl.adjustment_status,
      'payable',pl.payable,
      'category',sc.name_ar,
      'trace_id',t.id,
      'subject_ref',t.subject_ref,
      'produced_value',t.produced_value,
      'steps',t.steps
    ) ORDER BY p.master_job_number,pl.line_type)
    FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
    JOIN person p ON p.id=ps.person_id
    LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
    LEFT JOIN resolution_trace t ON t.id=pl.trace_id
    WHERE ps.payroll_run_id=(SELECT id FROM sequence2)
      AND p.master_job_number IN ('90012','90031','90034','90036','90037')
      AND pl.line_type IN ('income_tax','settlement_component')
  ), '[]'::json),
  'ss_assessments', COALESCE((
    SELECT json_agg(json_build_object(
      'alias_job_number',p.master_job_number,'registered_wage',p.ss_registered_wage::text,
      'pot',sa.pot::text,'employee_share',sa.employee_share::text,'employer_share',sa.employer_share::text,
      'covered',sa.covered,'coverage_basis',sa.coverage_basis,'pot_warning',sa.pot_warning,
      'warning_reason_code_id',sa.warning_reason_code_id,'posting_payslip_id',sa.posting_payslip_id,
      'ss_line_amount',pl.amount::text,'ss_line_exact_amount',pl.exact_amount::text,
      'ss_line_trace_id',pl.trace_id,'ss_line_trace_steps',t.steps
    ) ORDER BY p.master_job_number)
    FROM ss_assessment sa JOIN person p ON p.id=sa.person_id
    LEFT JOIN payslip_line pl ON pl.payslip_id=sa.posting_payslip_id AND pl.line_type='ss_employee'
    LEFT JOIN resolution_trace t ON t.id=pl.trace_id
    WHERE sa.year_month='2026-05' AND p.master_job_number IN ('90010','90028','90030')
  ), '[]'::json)
)::text;
COMMIT;
SQL

python3 - "$RUN_DIR/sql/stage2-maint05-tax-ss-readback.json" <<'PY'
import json,sys
from pathlib import Path
row=json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
if row.get('database')!='tajwal_qa_maint05_202605_snap_computed_r2' or not row.get('payroll_run_id'):
    raise SystemExit('Refused: targeted tax/SS readback is not from Maint05 _snap_computed_r2.')
lines=row.get('p7_and_tax_lines',[])
if sum(item.get('line_type')=='settlement_component' and item.get('adjustment_status')=='approved' and item.get('payable') is True for item in lines)!=5:
    raise SystemExit('Refused: expected five approved, payable P-7 lines are missing from the sequence-2 readback.')
if not any('settlement_component' in (definition.get('line_types_included') or []) for definition in row.get('taxable_base_definitions',[])):
    raise SystemExit('Refused: active tax-base definition does not name settlement_component.')
if len(row.get('ss_assessments',[]))!=3:
    raise SystemExit('Refused: targeted SS trace readback for N11, N29, N31 is incomplete.')
print(json.dumps({'database':row['database'],'sequence2_run_id':row['payroll_run_id'],'taxable_base_definitions':len(row['taxable_base_definitions']),
  'p7_tax_lines':len(lines),'approved_p7_lines':sum(item.get('line_type')=='settlement_component' and item.get('adjustment_status')=='approved' for item in lines),
  'ss_person_rows':len(row['ss_assessments'])}))
PY
