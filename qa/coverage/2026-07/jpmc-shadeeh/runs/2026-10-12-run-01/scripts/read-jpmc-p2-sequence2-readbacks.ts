import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_jpmc_202607'
if (config.expectedDb !== expectedDb || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new Error('P-2 sequence-2 readback requires the guarded JPMC database and ports 3580/4753.')
}

type Run = { id: string; version_kind: string; sequence: number; status: string }
type SiteRun = {
  database: string
  site: string
  department: string
  department_id: string
  period: string
  stage: string
  prior_run: Run
  sequence2_run: Run | null
  run_history_after: Run[]
  slips: Array<{ alias: string; status: string; halt_reason: string | null }>
}

const siteFiles = ['albayda', 'shadeeh'].map((site) => JSON.parse(readFileSync(
  path.join(config.runDir, 'data', `stage3-p2-${site}-sequence2.json`), 'utf8',
)) as SiteRun)
const expectedSites = ['الأبيض', 'الشيدية']
if (siteFiles.some((item, index) => item.database !== expectedDb || item.site !== expectedSites[index]
  || item.department !== 'Belt JPMC' || item.period !== '2026-07' || item.stage !== 'audit'
  || item.run_history_after.length !== 2 || item.prior_run.sequence !== 1
  || item.prior_run.status !== 'completed' || !item.sequence2_run || item.sequence2_run.sequence !== 2
  || item.sequence2_run.version_kind !== 'audit' || !['completed', 'halted', 'failed'].includes(item.sequence2_run.status))) {
  throw new Error(`Sequence-2 readback refused: run artifacts are incomplete or outside the expected scope: ${JSON.stringify(siteFiles.map(({ site, run_history_after, sequence2_run }) => ({ site, run_history_after, sequence2_run })))}`)
}

const sequence1Files = ['albayda', 'shadeeh'].map((site) => JSON.parse(readFileSync(
  path.join(config.runDir, 'data', `stage1-p2-${site}-run.json`), 'utf8',
)) as { database: string; persisted_runs: Run[] })
if (sequence1Files.some((item, index) => item.database !== expectedDb || item.persisted_runs.length !== 1
  || item.persisted_runs[0]?.id !== siteFiles[index]?.prior_run.id)) {
  throw new Error('Sequence-2 readback refused: sequence-1 run IDs do not match the accepted attempt-1 artifacts.')
}

const allRuns = siteFiles.flatMap((item) => [
  { id: item.prior_run.id, site: item.site, department_id: item.department_id, sequence: 1 },
  { id: item.sequence2_run!.id, site: item.site, department_id: item.department_id, sequence: 2 },
])
const latestRuns = siteFiles.map((item) => ({
  id: item.sequence2_run!.id,
  site: item.site,
  department_id: item.department_id,
  sequence: 2,
}))
const runValues = (rows: typeof allRuns) => rows.map((run) => `('${run.id.replaceAll("'", "''")}','${run.site.replaceAll("'", "''")}','${run.department_id.replaceAll("'", "''")}',${run.sequence})`).join(',')
const aliasCte = `aliases(alias, job_number) AS (SELECT 'J' || lpad(n::text,2,'0'), (89999+n)::text FROM generate_series(1,27) n)`
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `stage3-jpmc-p2-sequence2-${name}`, config }).result.trim()

const attendanceRaw = query(`
  WITH ${aliasCte}
  SELECT json_build_object(
    'database',current_database(),
    'records',COALESCE(json_agg(json_build_object(
      'alias',a.alias,'date',dc.entry_date::text,
      'record_id',ar.id,'attendance_record_ids',CASE WHEN ar.id IS NULL THEN '[]'::json ELSE json_build_array(ar.id) END,
      'classification_id',dc.id,'recorded_device_seconds',ar.device_seconds,'payable_seconds',ar.payable_seconds,
      'source_flag',ar.source_flag,'out_of_roster',ar.out_of_roster,
      'roster_seconds',dc.roster_seconds,'roster_day_kind',dc.roster_day_kind,
      'actual_seconds',dc.actual_seconds,'basic_seconds',dc.basic_seconds,'regular_seconds',dc.basic_seconds,
      'overtime_seconds',dc.overtime_seconds,'rest_day_seconds',dc.rest_day_seconds,
      'holiday_seconds',dc.holiday_seconds,'ph_allowance_seconds',dc.ph_allowance_seconds,
      'authorised_overtime_seconds',dc.authorised_overtime_seconds,'unauthorised_overtime_seconds',dc.unauthorised_overtime_seconds,
      'classification_source',dc.classification_source,'resolved_multipliers',dc.resolved_multipliers,
      'rule_set_id',dc.rule_set_id,'rule_set_version',dc.rule_set_version,
      'computed_by_run_id',dc.computed_by_run_id,'trace_id',dc.trace_id
    ) ORDER BY a.alias,dc.entry_date),'[]'::json)
  )::text
  FROM day_classification dc
  JOIN person p ON p.id=dc.person_id
  JOIN aliases a ON a.job_number=p.master_job_number
  LEFT JOIN attendance_record ar ON ar.id=dc.attendance_record_id
  WHERE dc.entry_date>=DATE '2026-07-01' AND dc.entry_date<DATE '2026-08-01'
`, 'attendance')
const attendanceDocument = JSON.parse(attendanceRaw) as { database: string; records: Array<Record<string, unknown>> }
if (attendanceDocument.database !== expectedDb || attendanceDocument.records.length !== 731) {
  throw new Error(`July attendance classification readback expected 731 rows in ${expectedDb}; got ${attendanceDocument.records.length}.`)
}

const payslipRaw = query(`
  WITH ${aliasCte}, runs(id,site,department_id,sequence) AS (VALUES ${runValues(latestRuns)})
  SELECT json_build_object(
    'database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object(
      'id',pr.id,'site',r.site,'department_id',r.department_id,'version_kind',pr.version_kind,
      'sequence',pr.sequence,'status',pr.status,'computed_at',pr.computed_at,'started_at',pr.started_at
    ) ORDER BY r.site) FROM runs r JOIN payroll_run pr ON pr.id=r.id),'[]'::json),
    'people',COALESCE((
      SELECT json_agg(json_build_object(
        'alias',a.alias,'job_number',p.master_job_number,'person_id',p.id,'person_name',p.name_ar,
        'ss_enrolled',p.ss_enrolled,'ss_registered_wage',p.ss_registered_wage::text,
        'ss_enrolled_from',to_char(p.ss_enrolled_from,'YYYY-MM-DD'),
        'payslip_id',ps.id,'contract_id',ps.employment_contract_id,'is_person_primary',ps.is_person_primary,
        'status',ps.status,'halt_reason',ps.halt_reason,'gross',ps.gross::text,
        'deductions',ps.deductions::text,'net',ps.net::text,
        'ss_employee_amount',COALESCE((SELECT sum(sl.amount) FROM payslip_line sl WHERE sl.payslip_id=ps.id AND (sl.line_type='ss_employee' OR sl.line_type ILIKE '%social%security%employee%')),0)::text,
        'ss_lines',COALESCE((SELECT json_agg(json_build_object('line_type',sl.line_type,'amount',sl.amount::text,'exact_amount',sl.exact_amount::text,'id',sl.id) ORDER BY sl.sequence) FROM payslip_line sl WHERE sl.payslip_id=ps.id AND (sl.line_type='ss_employee' OR sl.line_type ILIKE '%social%security%employee%')),'[]'::json),
        'lines',COALESCE((
          SELECT json_agg(json_build_object(
            'id',sl.id,'payslip_id',sl.payslip_id,'line_type',sl.line_type,'hour_class',sl.hour_class,
            'quantity_seconds',sl.quantity_seconds,'quantity',sl.quantity::text,
            'quantity_hours',CASE WHEN sl.quantity_seconds IS NOT NULL THEN (sl.quantity_seconds::numeric/3600)::text ELSE sl.quantity::text END,
            'unit_rate',sl.unit_rate::text,'exact_amount',sl.exact_amount::text,'amount',sl.amount::text,
            'rule_id',sl.rule_id,'rule_set_id',sl.rule_set_id,'rule_set_version',sl.rule_set_version,
            'trace_id',sl.trace_id,'attendance_record_id',sl.attendance_record_id,'payable',sl.payable,
            'source_status',sl.source_status,'sequence',sl.sequence,
            'classification_multipliers',dc.resolved_multipliers,
            'multiplier',CASE
              WHEN sl.hour_class IN ('overtime','ot') THEN COALESCE(dc.resolved_multipliers #>> '{ot,value}',dc.resolved_multipliers #>> '{overtime,value}')
              WHEN sl.hour_class IN ('rest_day','rest_day_work') THEN COALESCE(dc.resolved_multipliers #>> '{rest_day,value}',dc.resolved_multipliers #>> '{rest_day_work,value}')
              WHEN sl.hour_class IN ('holiday','holiday_work','ot_holiday') THEN COALESCE(dc.resolved_multipliers #>> '{ph,value}',dc.resolved_multipliers #>> '{holiday,value}',dc.resolved_multipliers #>> '{holiday_work,value}',dc.resolved_multipliers #>> '{ot_holiday,value}')
              ELSE NULL END
          ) ORDER BY sl.sequence)
          FROM payslip_line sl LEFT JOIN day_classification dc ON dc.attendance_record_id=sl.attendance_record_id
          WHERE sl.payslip_id=ps.id
        ),'[]'::json)
      ) ORDER BY a.alias) FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id
        JOIN person p ON p.id=ps.person_id JOIN aliases a ON a.job_number=p.master_job_number
    ),'[]'::json)
  )::text
`, 'payslips')
const payslipDocument = JSON.parse(payslipRaw) as { database: string; runs: Array<Record<string, unknown>>; people: Array<Record<string, unknown>> }
if (payslipDocument.database !== expectedDb || payslipDocument.runs.length !== 2 || payslipDocument.people.length !== 27) {
  throw new Error(`Latest sequence-2 readback expected two runs and 27 people; got ${JSON.stringify({ database: payslipDocument.database, runs: payslipDocument.runs.length, people: payslipDocument.people.length })}.`)
}
const lineCount = payslipDocument.people.reduce((total, row) => total + ((row.lines as unknown[] | undefined)?.length ?? 0), 0)
const runIds = latestRuns.map((run) => run.id)
const latestHalted = payslipDocument.people.filter((person) => person.status === 'halted').map((person) => ({ alias: person.alias, reason: person.halt_reason }))
const slips = {
  database: expectedDb,
  period: '2026-07',
  meta: {
    period: '2026-07',
    source: 'read-only payslip + payslip_line DB readback after sequence-2 audit runs for both department cells; no close/payment actions',
    payroll_run_ids: runIds,
    payroll_runs: payslipDocument.runs,
    payroll_computation_status: latestHalted.length ? 'halted' : 'completed',
    line_count: lineCount,
  },
  source: 'read-only stored payslip + payslip_line DB readback; multipliers are explicit when a line hour_class has a resolved classification multiplier',
  people: payslipDocument.people,
}
const attendance = {
  database: expectedDb,
  period: '2026-07',
  payroll_run_ids: runIds,
  meta: {
    period: '2026-07',
    source: 'read-only stored day_classification + attendance_record DB readback after both sequence-2 audit runs; P-2 does not create classifications',
    payroll_run_ids: runIds,
    payroll_computation_status: slips.meta.payroll_computation_status,
    attendance_records_in_scope: attendanceDocument.records.length,
  },
  source: 'read-only stored day_classification + attendance_record DB readback; P-2 does not create classifications',
  records: attendanceDocument.records,
}

const allRunCte = `runs(id,site,department_id,sequence) AS (VALUES ${runValues(allRuns)})`
const advanceRaw = query(`
  WITH ${aliasCte}, ${allRunCte}
  SELECT json_build_object(
    'database',current_database(),
    'installments',COALESCE((
      SELECT json_agg(json_build_object(
        'alias',a.alias,'advance_id',ad.id,'advance_status',ad.status,'recovery_status',ad.recovery_status,
        'installment_sequence',ai.sequence,'due_period',ai.due_period,'installment_amount',ai.amount::text,
        'migration_posted',ai.migration_posted,'posted_payslip_line_id',ai.posted_payslip_line_id,
        'line_type',sl.line_type,'line_amount',sl.amount::text,'line_exact_amount',sl.exact_amount::text,
        'payslip_id',ps.id,'payslip_status',ps.status,'halt_reason',ps.halt_reason,
        'payroll_run_id',pr.id,'payroll_run_sequence',pr.sequence,'payroll_run_status',pr.status,'site',r.site
      ) ORDER BY a.alias)
      FROM aliases a JOIN person p ON p.master_job_number=a.job_number
      JOIN advance ad ON ad.person_id=p.id
      JOIN advance_installment ai ON ai.advance_id=ad.id AND ai.due_period='2026-07'
      LEFT JOIN payslip_line sl ON sl.id=ai.posted_payslip_line_id
      LEFT JOIN payslip ps ON ps.id=sl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
      LEFT JOIN runs r ON r.id=pr.id
    ),'[]'::json),
    'advance_lines_in_both_sequences',COALESCE((
      SELECT json_agg(json_build_object(
        'alias',a.alias,'payslip_line_id',sl.id,'line_type',sl.line_type,'amount',sl.amount::text,
        'exact_amount',sl.exact_amount::text,'payslip_id',ps.id,'payslip_status',ps.status,
        'payroll_run_id',pr.id,'sequence',r.sequence,'run_status',pr.status,'site',r.site
      ) ORDER BY a.alias,r.sequence,sl.sequence)
      FROM payslip_line sl JOIN payslip ps ON ps.id=sl.payslip_id
      JOIN runs r ON r.id=ps.payroll_run_id JOIN payroll_run pr ON pr.id=r.id
      JOIN person p ON p.id=ps.person_id JOIN aliases a ON a.job_number=p.master_job_number
      WHERE sl.line_type='advance_repayment'
    ),'[]'::json)
  )::text
`, 'advance-binding')
const advanceReadback = JSON.parse(advanceRaw) as {
  database: string
  installments: Array<{ alias: string; installment_amount: string; posted_payslip_line_id: string | null; payroll_run_sequence: number | null; line_amount: string | null }>
  advance_lines_in_both_sequences: Array<{ alias: string; amount: string; sequence: number }>
}
if (advanceReadback.database !== expectedDb || advanceReadback.installments.length !== 10) {
  throw new Error(`Sequence-2 advance readback expected ten July installments in ${expectedDb}; got ${advanceReadback.installments.length}.`)
}
const advanceOutput = {
  ...advanceReadback,
  source: 'read-only advance_installment pointer + payslip_line/payslip/payroll_run readback after both sequence-2 P-2 runs',
  sequence1_run_ids: sequence1Files.map((item) => item.persisted_runs[0]!.id),
  sequence2_run_ids: runIds,
  posted_installment_count: advanceReadback.installments.filter((item) => item.posted_payslip_line_id !== null).length,
  bindings_by_sequence: advanceReadback.installments.reduce<Record<string, Array<{ alias: string; line_id: string | null; amount: string | null; run_sequence: number | null }>>>((grouped, item) => {
    const key = item.posted_payslip_line_id ? String(item.payroll_run_sequence) : 'unposted'
    ;(grouped[key] ??= []).push({ alias: item.alias, line_id: item.posted_payslip_line_id, amount: item.line_amount, run_sequence: item.payroll_run_sequence })
    return grouped
  }, {}),
}

const systemDir = path.join(config.runDir, 'system')
const dataDir = path.join(config.runDir, 'data')
mkdirSync(systemDir, { recursive: true, mode: 0o700 })
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(systemDir, 'attendance.json'), `${JSON.stringify(attendance, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(systemDir, 'payslips.json'), `${JSON.stringify(slips, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(dataDir, 'stage3-p2-advance-binding.json'), `${JSON.stringify(advanceOutput, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: expectedDb, runs: payslipDocument.runs, attendance_records: attendanceDocument.records.length, payslip_people: payslipDocument.people.length, line_count: lineCount, halted_slips: latestHalted, posted_installments: advanceOutput.posted_installment_count, bindings_by_sequence: Object.fromEntries(Object.entries(advanceOutput.bindings_by_sequence).map(([key, rows]) => [key, rows.map((row) => row.alias)])), advance_lines: advanceReadback.advance_lines_in_both_sequences.length })}\n`)
