import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607_r2')) {
  throw new Error(`P-2 readback refused for ${config.expectedDb}.`)
}
const p2 = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-r2-p2-run.json'), 'utf8')) as {
  database: string
  persisted_runs: Array<{ id: string; status: string; sequence: number; computed_at: string }>
}
if (p2.database !== config.expectedDb || p2.persisted_runs.length !== 1) {
  throw new Error('P-2 readback requires the one persisted July run in the guarded database.')
}
const run = p2.persisted_runs[0]!
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-r2-p2-preflight.json'), 'utf8')) as { attendance_records: number }
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{
  alias: string; jobNumber: string
}>
if (people.length !== 36) throw new Error(`Expected 36 registered Tadamon aliases, found ${people.length}.`)
const values = people.map(({ alias, jobNumber }) => `('${alias.replaceAll("'", "''")}','${jobNumber.replaceAll("'", "''")}')`).join(',')
const aliasesCte = `aliases(alias, job_number) AS (VALUES ${values})`
const q = (sql: string, name: string) => readonlyQuery(sql, { name: `tadamon-p2-system-${name}`, config }).result.trim()

const attendanceSql = `
  WITH ${aliasesCte}
  SELECT COALESCE(json_agg(json_build_object(
    'alias', a.alias,
    'date', dc.entry_date,
    'record_id', ar.id,
    'attendance_record_ids', CASE WHEN ar.id IS NULL THEN '[]'::json ELSE json_build_array(ar.id) END,
    'classification_id', dc.id,
    'recorded_device_seconds', ar.device_seconds,
    'payable_seconds', ar.payable_seconds,
    'source_flag', ar.source_flag,
    'out_of_roster', ar.out_of_roster,
    'roster_seconds', dc.roster_seconds,
    'roster_day_kind', dc.roster_day_kind,
    'actual_seconds', dc.actual_seconds,
    'basic_seconds', dc.basic_seconds,
    'regular_seconds', dc.basic_seconds,
    'overtime_seconds', dc.overtime_seconds,
    'rest_day_seconds', dc.rest_day_seconds,
    'holiday_seconds', dc.holiday_seconds,
    'ph_allowance_seconds', dc.ph_allowance_seconds,
    'authorised_overtime_seconds', dc.authorised_overtime_seconds,
    'unauthorised_overtime_seconds', dc.unauthorised_overtime_seconds,
    'classification_source', dc.classification_source,
    'resolved_multipliers', dc.resolved_multipliers,
    'rule_set_id', dc.rule_set_id,
    'rule_set_version', dc.rule_set_version,
    'computed_by_run_id', dc.computed_by_run_id,
    'trace_id', dc.trace_id
  ) ORDER BY a.alias, dc.entry_date), '[]'::json)::text
  FROM day_classification dc
  JOIN person p ON p.id=dc.person_id
  JOIN aliases a ON a.job_number=p.master_job_number
  LEFT JOIN attendance_record ar ON ar.id=dc.attendance_record_id
  WHERE dc.entry_date >= DATE '2026-07-01' AND dc.entry_date < DATE '2026-08-01'
`
const attendanceRaw = q(attendanceSql, 'attendance')
const attendanceRows = JSON.parse(attendanceRaw) as Array<Record<string, unknown>>
if (attendanceRows.length !== preflight.attendance_records) {
  throw new Error(`Stored July attendance classification rows expected ${preflight.attendance_records}; got ${attendanceRows.length}.`)
}
const attendance = {
  database: config.expectedDb,
  period: '2026-07',
  payroll_run_id: run.id,
  meta: {
    period: '2026-07',
    source: `read-only stored day_classification + attendance_record DB readback after final P-2 audit sequence ${run.sequence}; P-2 does not create classifications, so only classified attendance rows are included`,
    payroll_computation_status: run.status,
    payroll_run_ids: [run.id],
    attendance_records_in_scope: attendanceRows.length,
  },
  source: 'read-only stored day_classification + attendance_record DB readback; P-2 does not create classifications, so only classified attendance rows are included',
  records: attendanceRows,
}

const payslipSql = `
  WITH ${aliasesCte}
  SELECT COALESCE(json_agg(json_build_object(
    'alias', a.alias,
    'job_number', p.master_job_number,
    'person_id', p.id,
    'person_name', p.name_ar,
    'ss_enrolled', p.ss_enrolled,
    'ss_registered_wage', p.ss_registered_wage::text,
    'ss_enrolled_from', to_char(p.ss_enrolled_from,'YYYY-MM-DD'),
    'payslip_id', ps.id,
    'contract_id', ps.employment_contract_id,
    'is_person_primary', ps.is_person_primary,
    'status', ps.status,
    'halt_reason', ps.halt_reason,
    'gross', ps.gross::text,
    'deductions', ps.deductions::text,
    'net', ps.net::text,
    'ss_employee_amount', COALESCE((
      SELECT sum(sl.amount) FROM payslip_line sl
       WHERE sl.payslip_id=ps.id AND (sl.line_type='ss_employee' OR sl.line_type ILIKE '%social%security%employee%')
    ), 0)::text,
    'ss_lines', COALESCE((
      SELECT json_agg(json_build_object('line_type',sl.line_type,'amount',sl.amount::text,'exact_amount',sl.exact_amount::text,'id',sl.id) ORDER BY sl.sequence)
        FROM payslip_line sl WHERE sl.payslip_id=ps.id
         AND (sl.line_type='ss_employee' OR sl.line_type ILIKE '%social%security%employee%')
    ), '[]'::json),
    'lines', COALESCE((
      SELECT json_agg(json_build_object(
        'id',sl.id,'payslip_id',sl.payslip_id,'line_type',sl.line_type,'hour_class',sl.hour_class,
        'quantity_seconds',sl.quantity_seconds,'quantity',sl.quantity::text,
        'quantity_hours',CASE WHEN sl.quantity_seconds IS NOT NULL THEN (sl.quantity_seconds::numeric/3600)::text ELSE sl.quantity::text END,
        'unit_rate',sl.unit_rate::text,
        'exact_amount',sl.exact_amount::text,'amount',sl.amount::text,'rule_id',sl.rule_id,
        'rule_set_id',sl.rule_set_id,'rule_set_version',sl.rule_set_version,'trace_id',sl.trace_id,
        'attendance_record_id',sl.attendance_record_id,'payable',sl.payable,'source_status',sl.source_status,
        'sequence',sl.sequence,'classification_multipliers',dc.resolved_multipliers,
        'multiplier', CASE
          WHEN sl.hour_class IN ('overtime','ot') THEN COALESCE(dc.resolved_multipliers #>> '{ot,value}',dc.resolved_multipliers #>> '{overtime,value}')
          WHEN sl.hour_class IN ('rest_day','rest_day_work') THEN COALESCE(dc.resolved_multipliers #>> '{rest_day,value}',dc.resolved_multipliers #>> '{rest_day_work,value}')
          WHEN sl.hour_class IN ('holiday','holiday_work','ot_holiday') THEN COALESCE(dc.resolved_multipliers #>> '{ph,value}',dc.resolved_multipliers #>> '{holiday,value}',dc.resolved_multipliers #>> '{holiday_work,value}',dc.resolved_multipliers #>> '{ot_holiday,value}')
          ELSE NULL
        END
      ) ORDER BY sl.sequence)
        FROM payslip_line sl LEFT JOIN day_classification dc ON dc.attendance_record_id=sl.attendance_record_id
       WHERE sl.payslip_id=ps.id
    ), '[]'::json)
  ) ORDER BY a.alias, ps.is_person_primary DESC, ps.id), '[]'::json)::text
  FROM payslip ps
  JOIN person p ON p.id=ps.person_id
  JOIN aliases a ON a.job_number=p.master_job_number
  WHERE ps.payroll_run_id='${run.id.replaceAll("'", "''")}'
`
const payslipRaw = q(payslipSql, 'payslips')
const payslipPeople = JSON.parse(payslipRaw) as Array<Record<string, unknown>>
if (payslipPeople.length !== 36) {
  throw new Error(`P-2 payslip readback expected 36 alias rows; got ${payslipPeople.length}.`)
}
const payslips = {
  database: config.expectedDb,
  period: '2026-07',
  payroll_run_id: run.id,
  run_status: run.status,
  meta: {
    period: '2026-07',
    source: `read-only payslip + payslip_line DB readback after final P-2 audit sequence ${run.sequence}; halted slips carry no person-level deduction lines`,
    payroll_run_ids: [run.id],
    payroll_computation_status: run.status,
  },
  source: `read-only payslip + payslip_line DB readback after final P-2 audit sequence ${run.sequence}; multiplier is explicit only when line hour_class has a resolved classification multiplier`,
  people: payslipPeople,
}

const systemDir = path.join(config.runDir, 'system')
mkdirSync(systemDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(systemDir, 'attendance.json'), `${JSON.stringify(attendance, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(systemDir, 'payslips.json'), `${JSON.stringify(payslips, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: config.expectedDb, run_id: run.id, run_status: run.status, attendance_days: attendanceRows.length, payslip_alias_rows: payslipPeople.length, halted_slips: payslipPeople.filter((person) => person.status === 'halted').length, line_count: payslipPeople.reduce((total, person) => total + ((person.lines as unknown[])?.length ?? 0), 0) })}\n`)
