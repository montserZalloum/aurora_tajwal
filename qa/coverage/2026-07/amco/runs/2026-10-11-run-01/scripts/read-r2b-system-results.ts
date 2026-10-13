import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
type DbRow = Record<string, any>

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO system readback requires the guarded r2b DB and 3560/4733 stack.')
}
const readJson = <T>(relative: string) => JSON.parse(readFileSync(path.join(config.runDir, relative), 'utf8')) as T
const people = readJson<Person[]>('data/registered-people.json')
const billingUi = readJson<{ response?: { run_id?: string } }>('data/billing-run-ui-result.json')
const billingRunId = String(billingUi.response?.run_id ?? '')
if (!billingRunId) throw new Error('B-1 UI result has no billing run id.')
const payrollRecompute = readJson<{
  runs: Array<{ department_code: string; ui: Record<string, any>; sql_readback: Record<string, any> }>
  error?: { kind?: string; message?: string; completed_department_count?: number }
  preexisting_halted_run_count?: number
}>('data/payroll-recompute-r2b.json')
const runIds = payrollRecompute.runs.map((run) => String(run.sql_readback.id ?? '')).filter(Boolean)
if (runIds.length !== 3) throw new Error(`Expected three successful r2b P-2 reruns, found ${runIds.length}.`)
const payrollUi = {
  runs: payrollRecompute.runs.map(run => ({
    id: String(run.sql_readback.id), department_code: run.department_code,
    status: run.sql_readback.status, sequence: run.sql_readback.sequence,
    halt_reasons: run.sql_readback.halt_reasons, response: run.ui.response,
  })),
  error: payrollRecompute.error ?? null,
  run_count_before: payrollRecompute.preexisting_halted_run_count,
}

for (const person of people) {
  if (!/^A\d{2}$/.test(person.alias) || !/^[A-Za-z0-9_-]+$/.test(person.personId)) {
    throw new Error(`Unexpected alias/person ID in registered-people.json: ${JSON.stringify(person)}`)
  }
}
const aliasValues = people.map((person) => `('${person.alias}','${person.personId}')`).join(',')
const queryJson = (name: string, sql: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as DbRow[]
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const key = (alias: string, date: string) => `${alias}|${date}`

const attendanceRows = queryJson('amco-system-attendance-readback', `
  WITH alias_people(alias, person_id) AS (VALUES ${aliasValues})
  SELECT COALESCE(json_agg(json_build_object(
    'alias', ap.alias,
    'date', ar.entry_date::text,
    'attendance_record_id', ar.id,
    'day_classification_id', dc.id,
    'actual_seconds', COALESCE(dc.actual_seconds, ar.payable_seconds, 0),
    'regular_seconds', COALESCE(dc.basic_seconds, 0),
    'overtime_seconds', COALESCE(dc.overtime_seconds, 0),
    'rest_day_seconds', COALESCE(dc.rest_day_seconds, 0),
    'holiday_seconds', COALESCE(dc.holiday_seconds, 0),
    'authorised_overtime_seconds', COALESCE(dc.authorised_overtime_seconds, 0),
    'unauthorised_overtime_seconds', COALESCE(dc.unauthorised_overtime_seconds, 0),
    'roster_seconds', dc.roster_seconds,
    'roster_day_kind', dc.roster_day_kind,
    'classification_source', dc.classification_source,
    'rule_set_id', dc.rule_set_id,
    'rule_set_version', dc.rule_set_version,
    'classification_trace_id', dc.trace_id
  ) ORDER BY ap.alias, ar.entry_date, ar.id) FILTER (WHERE ar.id IS NOT NULL), '[]'::json)::text
    FROM alias_people ap
    LEFT JOIN attendance_record ar ON ar.person_id=ap.person_id
      AND ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
      AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
      AND NOT ar.voided_by_reattribution
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
`)
const billingClassRows = queryJson('amco-system-billing-classification-readback', `
  WITH alias_people(alias, person_id) AS (VALUES ${aliasValues})
  SELECT COALESCE(json_agg(json_build_object(
    'alias', ap.alias,
    'date', bc.entry_date::text,
    'attendance_record_id', bc.attendance_record_id,
    'billing_classification_id', bc.id,
    'actual_seconds', bc.actual_seconds,
    'regular_seconds', bc.regular_seconds,
    'overtime_seconds', bc.overtime_seconds,
    'overtime_holiday_seconds', bc.overtime_holiday_seconds,
    'held_overtime_seconds', bc.held_overtime_seconds,
    'source_code', bc.source_code,
    'face', bc.face,
    'rule_set_id', bc.rule_set_id,
    'rule_set_version', bc.rule_set_version,
    'trace_id', bc.trace_id
  ) ORDER BY ap.alias, bc.entry_date, bc.id) FILTER (WHERE bc.id IS NOT NULL), '[]'::json)::text
    FROM alias_people ap
    LEFT JOIN billing_classification bc ON bc.person_id=ap.person_id
      AND bc.entry_date >= DATE '2026-07-01' AND bc.entry_date < DATE '2026-08-01'
      AND bc.superseded_at IS NULL
`)
const billingLineRows = queryJson('amco-system-billing-lines-readback', `
  WITH alias_people(alias, person_id) AS (VALUES ${aliasValues})
  SELECT COALESCE(json_agg(json_build_object(
    'alias', ap.alias,
    'date', bl.entry_date::text,
    'line_id', bl.id,
    'attendance_record_id', bl.attendance_record_id,
    'hour_class', bl.hour_class,
    'quantity_seconds', bl.quantity_seconds,
    'quantity', bl.quantity::text,
    'unit_rate', bl.unit_rate::text,
    'amount', bl.amount::text,
    'status', bl.status,
    'classification_source', bl.classification_source
  ) ORDER BY ap.alias, bl.entry_date, bl.id) FILTER (WHERE bl.id IS NOT NULL), '[]'::json)::text
    FROM alias_people ap
    LEFT JOIN billing_line bl ON bl.person_id=ap.person_id AND bl.run_id='${billingRunId}'
`)
const billingRun = JSON.parse(readonlyQuery(`
  SELECT to_jsonb(br)::text FROM billing_run br WHERE br.id='${billingRunId}'
`, { name: 'amco-system-billing-run-readback', config }).result.trim()) as Record<string, any> | null
if (!billingRun) throw new Error(`Billing run ${billingRunId} vanished from the guarded database.`)
const billingScope = readJson<{
  candidates?: string | number | { candidates?: string | number }
  attendanceLinkage?: { records?: number }
  attendance_linkage?: { records?: number }
}>('data/billing-scope-r2-after-contract-linkage.json')
const billingScopeCount = Number(typeof billingScope.candidates === 'object'
  ? billingScope.candidates?.candidates ?? 0
  : billingScope.candidates ?? 0)

const emptyDay = (alias: string, date: string) => ({
  alias, date,
  record_ids: [] as string[],
  attendance_record_ids: [] as string[],
  classification_ids: [] as string[],
  actual_seconds: 0,
  payroll_classification: { regular_seconds: 0, overtime_seconds: 0, rest_day_seconds: 0, holiday_seconds: 0, authorised_overtime_seconds: 0, unauthorised_overtime_seconds: 0 },
  source_records: [] as DbRow[],
})
const attendanceByDay = new Map<string, ReturnType<typeof emptyDay>>()
for (const person of people) for (const date of dates) attendanceByDay.set(key(person.alias, date), emptyDay(person.alias, date))
for (const row of attendanceRows) {
  const day = attendanceByDay.get(key(String(row.alias), String(row.date)))
  if (!day) continue
  day.record_ids.push(String(row.attendance_record_id))
  day.attendance_record_ids.push(String(row.attendance_record_id))
  if (row.day_classification_id) day.classification_ids.push(String(row.day_classification_id))
  day.actual_seconds += Number(row.actual_seconds ?? 0)
  for (const field of ['regular_seconds', 'overtime_seconds', 'rest_day_seconds', 'holiday_seconds', 'authorised_overtime_seconds', 'unauthorised_overtime_seconds'] as const) {
    day.payroll_classification[field] += Number(row[field] ?? 0)
  }
  day.source_records.push(row)
}
const attendanceDays = [...attendanceByDay.values()]

const emptyBillingDay = (alias: string, date: string) => ({
  alias, date,
  record_ids: [] as string[],
  attendance_record_ids: [] as string[],
  classification_ids: [] as string[],
  line_ids: [] as string[],
  billing_classification: { regular_seconds: 0, overtime_seconds: 0, overtime_holiday_seconds: 0 },
  line_seconds_by_class: {} as Record<string, number>,
})
const billingByDay = new Map<string, ReturnType<typeof emptyBillingDay>>()
for (const person of people) for (const date of dates) billingByDay.set(key(person.alias, date), emptyBillingDay(person.alias, date))
for (const row of billingClassRows) {
  const day = billingByDay.get(key(String(row.alias), String(row.date)))
  if (!day) continue
  day.record_ids.push(String(row.billing_classification_id))
  day.attendance_record_ids.push(String(row.attendance_record_id))
  day.classification_ids.push(String(row.billing_classification_id))
  day.billing_classification.regular_seconds += Number(row.regular_seconds ?? 0)
  day.billing_classification.overtime_seconds += Number(row.overtime_seconds ?? 0)
  day.billing_classification.overtime_holiday_seconds += Number(row.overtime_holiday_seconds ?? 0)
}
for (const row of billingLineRows) {
  const day = billingByDay.get(key(String(row.alias), String(row.date)))
  if (!day) continue
  day.line_ids.push(String(row.line_id))
  day.line_seconds_by_class[String(row.hour_class ?? 'unknown')] = (day.line_seconds_by_class[String(row.hour_class ?? 'unknown')] ?? 0) + Number(row.quantity_seconds ?? 0)
}
const billingDays = [...billingByDay.values()]

const payrollRuns = queryJson('amco-system-payroll-runs-readback', `
  SELECT COALESCE(json_agg(json_build_object(
    'id', pr.id, 'sequence', pr.sequence, 'version_kind', pr.version_kind, 'status', pr.status,
    'accounting_period_id', pr.accounting_period_id, 'period', trim(ap.year_month::text),
    'department_id', ap.department_id, 'department_code', d.code, 'department_name', d.name_ar,
    'rule_set_version', pr.rule_set_version, 'halt_reasons', pr.halt_reasons,
    'started_at', pr.started_at, 'finished_at', pr.finished_at
  ) ORDER BY d.code, pr.sequence), '[]'::json)::text
  FROM payroll_run pr
  JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE pr.id IN (${runIds.map(id => `'${id.replaceAll("'", "''")}'`).join(',')})
`)
const slipRows = runIds.length ? queryJson('amco-system-payslips-readback', `
  WITH alias_people(alias, person_id) AS (VALUES ${aliasValues})
  SELECT COALESCE(json_agg(json_build_object(
    'alias', ap.alias, 'job_number', person.master_job_number,
    'payslip_id', slip.id, 'payroll_run_id', slip.payroll_run_id,
    'employment_contract_id', slip.employment_contract_id, 'is_person_primary', slip.is_person_primary,
    'status', slip.status, 'gross', slip.gross::text, 'deductions', slip.deductions::text, 'net', slip.net::text,
    'lines', (
      SELECT COALESCE(json_agg(json_build_object(
        'id', pl.id, 'line_type', pl.line_type, 'hour_class', pl.hour_class,
        'quantity_seconds', pl.quantity_seconds, 'quantity', pl.quantity::text,
        'unit_rate', pl.unit_rate::text, 'exact_amount', pl.exact_amount::text, 'amount', pl.amount::text,
        'rule_id', pl.rule_id, 'rule_set_id', pl.rule_set_id, 'rule_set_version', pl.rule_set_version,
        'trace_id', pl.trace_id,
        'trace_steps', (SELECT rt.steps FROM resolution_trace rt WHERE rt.id=pl.trace_id ORDER BY rt.computed_at DESC LIMIT 1),
        'payable', pl.payable, 'attendance_record_id', pl.attendance_record_id, 'source_status', pl.source_status
      ) ORDER BY pl.sequence, pl.id), '[]'::json)
        FROM payslip_line pl WHERE pl.payslip_id=slip.id
    )
  ) ORDER BY ap.alias, slip.payroll_run_id, slip.id) FILTER (WHERE slip.id IS NOT NULL), '[]'::json)::text
    FROM alias_people ap
    JOIN person ON person.id=ap.person_id
    LEFT JOIN payslip slip ON slip.person_id=ap.person_id AND slip.payroll_run_id=ANY(ARRAY[${runIds.map((id) => `'${id}'`).join(',')}]::text[])
`) : []

const payslipsByAlias = new Map(people.map((person) => [person.alias, {
  alias: person.alias, job_number: person.jobNumber, payroll_runs: [] as DbRow[],
  hour_quantities_seconds: {} as Record<string, number>, hour_quantities_hours: {} as Record<string, number>, lines: [] as DbRow[],
}]))
for (const slip of slipRows) {
  const person = payslipsByAlias.get(String(slip.alias))
  if (!person) continue
  const lines = (Array.isArray(slip.lines) ? slip.lines : []) as DbRow[]
  person.payroll_runs.push({ payroll_run_id: slip.payroll_run_id, payslip_id: slip.payslip_id, status: slip.status, gross: slip.gross, deductions: slip.deductions, net: slip.net })
  for (const line of lines) {
    const seconds = Number(line.quantity_seconds ?? 0)
    const unitRate = Number(line.unit_rate ?? 0)
    const exactAmount = Number(line.exact_amount ?? 0)
    const observedMultiplier = seconds > 0 && unitRate > 0
      ? Number((exactAmount / ((seconds / 3600) * unitRate)).toFixed(4))
      : null
    person.lines.push({ ...line, observed_multiplier_from_amount_vs_base_unit_rate: observedMultiplier, payroll_run_id: slip.payroll_run_id, payslip_id: slip.payslip_id })
    if (line.hour_class && line.quantity_seconds !== null) {
      const hourClass = String(line.hour_class)
      person.hour_quantities_seconds[hourClass] = (person.hour_quantities_seconds[hourClass] ?? 0) + seconds
      person.hour_quantities_hours[hourClass] = Number((person.hour_quantities_seconds[hourClass] / 3600).toFixed(4))
    }
  }
}
const p2UiResults = payrollUi
const a10Refusal = readJson<{ payload?: { message_en?: string }; inputValue?: string; status?: number }>('data/a10-weekday-scalar-array-ui-refusal.json')
const taxWorkaround = readJson<{ after_effective_july_brackets?: number; taxable_base_definition_readback?: { line_types_included?: string[] } }>('data/workaround-tax-brackets.json')
const haltedPeople = new Set(payrollUi.runs.flatMap(run => ((run.halt_reasons ?? []) as Array<{ person_id?: string }>).map(halt => halt.person_id).filter((id): id is string => !!id)))
const haltCounts = new Map<string, number>()
for (const run of payrollUi.runs) for (const halt of (run.halt_reasons ?? []) as Array<{ reason?: string }>) {
  const reason = halt.reason ?? 'unknown'
  haltCounts.set(reason, (haltCounts.get(reason) ?? 0) + 1)
}
const payrollHasHalts = payrollRuns.some(run => run.status === 'halted')
const payrollStatus = runIds.length === 0 ? 'not_computed' : payrollHasHalts ? 'halted_with_person_holds' : 'computed'
const classificationFreshness = JSON.parse(readonlyQuery(`
  WITH coverage AS (
    SELECT * FROM classification_coverage(
      ARRAY(SELECT ec.id FROM employment_contract ec JOIN department d ON d.id=ec.department_id WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')),
      DATE '2026-07-01', DATE '2026-07-31'
    )
  )
  SELECT json_build_object('records',COALESCE(sum(records),0)::int,'classified',COALESCE(sum(classified),0)::int,'missing',COALESCE(sum(missing),0)::int,'stale',COALESCE(sum(stale),0)::int,'halted_missing',COALESCE(sum(halted),0)::int)::text FROM coverage
`, { name: 'amco-r2b-system-classification-freshness', config }).result.trim()) as Record<string, number>
const billingMeta = {
  run_id: billingRun.id,
  status: billingRun.status,
  counts: billingRun.counts,
  candidate_records: billingScopeCount,
  attendance_records_in_scope: billingScope.attendanceLinkage?.records ?? billingScope.attendance_linkage?.records ?? null,
  line_count: billingLineRows.length,
  no_candidate_reason: billingScopeCount === 0
    ? 'B-1 found no billable candidates; inspect data/billing-scope-r2-after-contract-linkage.json for the read-only scope evidence.'
    : null,
  weekday_array_ui_refusal: `A-10 refused weekday_as_holiday as scalar text (HTTP ${a10Refusal.status ?? '422'}): ${a10Refusal.payload?.message_en ?? 'the UI sent a string where the rule schema expects an array'}`,
  weekday_array_workaround: 'Applied through the same-role A-10 API endpoint with JSON [5]; exact request/response: data/workaround-a10-weekday-as-holiday.json.',
  money_compared: false,
}

const systemDir = path.join(config.runDir, 'system')
mkdirSync(systemDir, { recursive: true, mode: 0o700 })
const attendanceOutput = {
  meta: {
    database: config.expectedDb,
    period: '2026-07',
    source: 'attendance_record + day_classification read-only SQL',
    row_count: attendanceDays.length,
    source_record_count: attendanceRows.length,
    classified_record_count: attendanceRows.filter((row) => row.day_classification_id).length,
    classification_freshness: classificationFreshness,
    payroll_computation_status: payrollStatus,
    payroll_run_ids: runIds,
    payroll_attempt_refusal: payrollUi.error ?? null,
    payroll_run_statuses: payrollRuns.map(run => ({ run_id: run.id, department_code: run.department_code, status: run.status })),
  },
  days: attendanceDays,
}
const payslipsOutput = {
  meta: {
    database: config.expectedDb,
    period: '2026-07',
    source: 'P-2 UI run results + payroll_run/payslip/payslip_line read-only SQL',
    computation_status: payrollStatus,
    payroll_run_ids: runIds,
    ui_run_count_before: p2UiResults.run_count_before ?? null,
    ui_run_results: p2UiResults.runs,
    ui_refusal: p2UiResults.error ?? null,
    runs: payrollRuns,
    line_code_map: { basic: 'basic', overtime: 'overtime', rest_day: 'rest_day_work', holiday: 'holiday_work' },
    rate_and_multiplier_basis: 'unit_rate is the stored base hourly rate; observed multiplier = exact_amount / ((quantity_seconds / 3600) * unit_rate).',
    people_with_payslips: new Set(slipRows.map(slip => String(slip.alias))).size,
    payslip_count: slipRows.length,
    halted_people: haltedPeople.size,
    halt_counts_by_reason: Object.fromEntries(haltCounts),
    effective_tax_brackets_july: taxWorkaround.after_effective_july_brackets ?? null,
    tax_workaround: 'WORKAROUND from the repository Jordan-2026 seed; money is client_input and not compared.',
    money_compared: false,
  },
  people: [...payslipsByAlias.values()],
}
const billingOutput = {
  meta: { database: config.expectedDb, period: '2026-07', source: 'B-1 UI run result + billing_classification/billing_line read-only SQL', ...billingMeta },
  days: billingDays,
  lines: billingLineRows,
}
for (const [file, output] of [['attendance.json', attendanceOutput], ['payslips.json', payslipsOutput], ['billing.json', billingOutput]] as const) {
  const currentPath = path.join(systemDir, file)
  const r2Path = path.join(systemDir, file.replace('.json', '-r2.json'))
  if (existsSync(currentPath) && !existsSync(r2Path)) copyFileSync(currentPath, r2Path)
  writeFileSync(currentPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
}
process.stdout.write(JSON.stringify({
  attendance: attendanceOutput.meta,
  payroll: { run_ids: runIds, run_count: payrollRuns.length, payslip_count: slipRows.length },
  billing: billingOutput.meta,
  paths: ['system/attendance.json', 'system/payslips.json', 'system/billing.json'],
}, null, 2) + '\n')
