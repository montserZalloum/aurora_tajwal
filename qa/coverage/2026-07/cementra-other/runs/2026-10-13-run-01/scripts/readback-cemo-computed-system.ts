import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const snapshotDb = 'tajwal_qa_cemo_202607_snap_computed'
if (config.expectedDb !== snapshotDb || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', `CEMO computed readback requires snapshot ${snapshotDb} with its guarded 3590/4763 environment.`)
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; name: string }>
  contracts: Array<{ id: string; personId: string; jobNumber: string; alias: string; contractKey: string; contractRole: string; salaryRow: number; isPrimary: boolean; payRate: string; jobTitle: string }>
}
const run = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cemo-p2-run.json'), 'utf8')) as {
  database: string; persistedRunCount: number; runs: Array<{ id: string; status: string; sequence: number }>
}
if (run.database !== 'tajwal_qa_cemo_202607' || run.persistedRunCount !== 1 || run.runs.length !== 1 || run.runs[0]?.status !== 'completed') {
  throw new HarnessError('CONFIGURATION', 'System readback requires the one completed CEMO audit run recorded before snapshot.')
}
const runId = run.runs[0]!.id
const siteId = world.scope.site.id.replaceAll("'", "''")
const departmentId = world.scope.department.id.replaceAll("'", "''")
const runSqlId = runId.replaceAll("'", "''")
const sql = (statement: string, name: string) => readonlyQuery(statement, { name: `stage2-cemo-${name}`, config })

const attendanceQuery = sql(`
  SELECT json_build_object(
    'database',current_database(),
    'records',COALESCE(json_agg(json_build_object(
      'record_id',ar.id,'attendance_record_ids',json_build_array(ar.id),'alias',p.master_job_number,'job_number',p.master_job_number,'person_id',p.id,
      'contract_id',ec.id,'date',ar.entry_date::text,'recorded_device_seconds',ar.device_seconds,'payable_seconds',ar.payable_seconds,
      'source_flag',ar.source_flag,'out_of_roster',ar.out_of_roster,'out_of_roster_accepted_by',ar.out_of_roster_accepted_by,
      'out_of_roster_accepted_at',ar.out_of_roster_accepted_at,'voided_by_reattribution',ar.voided_by_reattribution,
      'classification_id',dc.id,'classification',CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object(
        'roster_seconds',dc.roster_seconds,'roster_day_kind',dc.roster_day_kind,'actual_seconds',dc.actual_seconds,
        'basic_seconds',dc.basic_seconds,'regular_seconds',dc.basic_seconds,'overtime_seconds',dc.overtime_seconds,
        'rest_day_seconds',dc.rest_day_seconds,'holiday_seconds',dc.holiday_seconds,'ph_allowance_seconds',dc.ph_allowance_seconds,
        'authorised_overtime_seconds',dc.authorised_overtime_seconds,'unauthorised_overtime_seconds',dc.unauthorised_overtime_seconds,
        'classification_source',dc.classification_source,'resolved_multipliers',dc.resolved_multipliers,
        'rule_set_id',dc.rule_set_id,'rule_set_version',dc.rule_set_version,'trace_id',dc.trace_id,
        'computed_by_run_id',dc.computed_by_run_id,'qualifies_as_worked_day',dc.qualifies_as_worked_day
      ) END
    ) ORDER BY p.master_job_number,ar.entry_date,ec.id),'[]'::json),
    'c07_segments',COALESCE((SELECT json_agg(json_build_object(
      'pair_id',pp.id,'batch_id',ib.id,'source_file',ib.source_file_name,'entry_date',pp.entry_date::text,
      'in_at',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'out_at',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'duration_seconds',pp.duration_seconds,'contract_id',pp.employment_contract_id,
      'held_by_item_id',pp.held_by_item_id,'superseded_by_pair_id',pp.superseded_by_pair_id
    ) ORDER BY pp.entry_date,pp.in_at,pp.id) FROM punch_pair pp JOIN person px ON px.id=pp.person_id
      JOIN import_batch ib ON ib.id=pp.import_batch_id WHERE px.id='${world.persons.find(row => row.alias === 'C07')!.id.replaceAll("'", "''")}'
        AND pp.entry_date>=DATE '2026-07-01' AND pp.entry_date<DATE '2026-08-01'),'[]'::json)
  )::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id
  JOIN employment_contract ec ON ec.id=ar.employment_contract_id
  LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}'
    AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND NOT ar.voided_by_reattribution
`, 'attendance-classification')
const attendanceRaw = JSON.parse(attendanceQuery.result.trim()) as {
  database: string; records: Array<Record<string, any>>; c07_segments: Array<Record<string, any>>
}
if (attendanceRaw.database !== snapshotDb || attendanceRaw.records.length !== 304 || attendanceRaw.records.some(row => !row.classification)) {
  throw new HarnessError('DATABASE', `CEMO attendance/classification readback expected 304 classified records: ${JSON.stringify({ database: attendanceRaw.database, rows: attendanceRaw.records.length, unclassified: attendanceRaw.records.filter(row => !row.classification).length })}.`)
}
const personById = new Map(world.persons.map(row => [row.id, row]))
const contractById = new Map(world.contracts.map(row => [row.id, row]))
const contractByJobRole = new Map(world.contracts.map(row => [`${row.jobNumber}:${row.contractRole}`, row]))
const records = attendanceRaw.records.map(row => {
  const person = personById.get(String(row.person_id))
  const contract = contractById.get(String(row.contract_id))
  if (!person || !contract) throw new HarnessError('DATABASE', `CEMO attendance row lacks stage-1 alias/contract mapping: ${JSON.stringify(row)}.`)
  return { ...row, alias: person.alias, contract: contract.contractRole, contract_code: contract.contractRole,
    contract_key: contract.contractKey, salary_row: contract.salaryRow, contract_primary: contract.isPrimary,
    job_title: contract.jobTitle, rate_jod_per_hour: contract.payRate }
})
const attendanceByContract = new Map<string, Record<string, unknown>>()
for (const contract of world.contracts) {
  const rows = records.filter(row => row.contract_id === contract.id)
  attendanceByContract.set(contract.contractKey, {
    alias: contract.alias, contract: contract.contractRole, contract_key: contract.contractKey, salary_row: contract.salaryRow,
    contract_id: contract.id, is_primary: contract.isPrimary, job_title: contract.jobTitle, rate_jod_per_hour: contract.payRate,
    attendance_rows: rows.length,
    recorded_device_seconds: rows.reduce((sum, row) => sum + Number(row.recorded_device_seconds ?? 0), 0),
    payable_seconds: rows.reduce((sum, row) => sum + Number(row.payable_seconds ?? 0), 0),
    basic_seconds: rows.reduce((sum, row) => sum + Number(row.classification.basic_seconds ?? 0), 0),
    overtime_seconds: rows.reduce((sum, row) => sum + Number(row.classification.overtime_seconds ?? 0), 0),
    rest_day_seconds: rows.reduce((sum, row) => sum + Number(row.classification.rest_day_seconds ?? 0), 0),
    holiday_seconds: rows.reduce((sum, row) => sum + Number(row.classification.holiday_seconds ?? 0), 0),
  })
}
const pairSegments = attendanceRaw.c07_segments.map(row => {
  const contract = contractById.get(String(row.contract_id))
  return { ...row, alias: 'C07', contract: contract?.contractRole ?? null, contractKey: contract?.contractKey ?? null,
    salaryRow: contract?.salaryRow ?? null, expectedRateJodPerHour: contract?.payRate ?? null }
})
const attendanceDocument = {
  database: snapshotDb, period: '2026-07', client: world.scope.client.name, site: world.scope.site.name, department: world.scope.department.name,
  payroll_run_id: runId, payroll_run_status: 'completed',
  source: 'Read-only attendance_record and day_classification rows from immutable _snap_computed; records retain one contract ID and SALARY row each. Queue-resolved punches remain available as exact C07 device-pair segments below.',
  attendance_records: records.length, classification_records: records.filter(row => row.classification_id).length,
  contract_totals: [...attendanceByContract.values()], records,
  c07_segments: pairSegments,
  sqlEvidence: [attendanceQuery.path],
}

const payslipQuery = sql(`
  WITH run AS (SELECT id,version_kind,sequence,status,computed_at,started_at FROM payroll_run WHERE id='${runSqlId}')
  SELECT json_build_object(
    'database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',r.id,'version_kind',r.version_kind,'sequence',r.sequence,'status',r.status,'computed_at',r.computed_at,'started_at',r.started_at)) FROM run r),'[]'::json),
    'slips',COALESCE((SELECT json_agg(json_build_object(
      'payslip_id',ps.id,'person_id',p.id,'job_number',p.master_job_number,'person_name',p.name_ar,
      'contract_id',ps.employment_contract_id,'is_person_primary',ps.is_person_primary,'status',ps.status,'halt_reason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payroll_run_id',ps.payroll_run_id,
      'lines',COALESCE((SELECT json_agg(json_build_object(
        'id',sl.id,'payslip_id',sl.payslip_id,'line_type',sl.line_type,'hour_class',sl.hour_class,
        'quantity_seconds',sl.quantity_seconds,'quantity',sl.quantity::text,
        'quantity_hours',CASE WHEN sl.quantity_seconds IS NOT NULL THEN (sl.quantity_seconds::numeric/3600)::text ELSE sl.quantity::text END,
        'unit_rate',sl.unit_rate::text,'exact_amount',sl.exact_amount::text,'amount',sl.amount::text,
        'rule_id',sl.rule_id,'rule_set_id',sl.rule_set_id,'rule_set_version',sl.rule_set_version,
        'trace_id',sl.trace_id,'attendance_record_id',sl.attendance_record_id,'payable',sl.payable,
        'source_status',sl.source_status,'sequence',sl.sequence
      ) ORDER BY sl.sequence) FROM payslip_line sl WHERE sl.payslip_id=ps.id),'[]'::json)
    ) ORDER BY p.master_job_number,ec.is_primary DESC,ec.created_at,ec.id)
      FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
      JOIN run r ON r.id=ps.payroll_run_id WHERE ec.site_id='${siteId}') ,'[]'::json)
  )::text
`, 'payslip-lines')
const payslipRaw = JSON.parse(payslipQuery.result.trim()) as { database: string; runs: Array<Record<string, any>>; slips: Array<Record<string, any>> }
if (payslipRaw.database !== snapshotDb || payslipRaw.runs.length !== 1 || payslipRaw.slips.length !== 19) {
  throw new HarnessError('DATABASE', `CEMO final payslip readback expected one run/19 contract slips: ${JSON.stringify({ database: payslipRaw.database, runs: payslipRaw.runs.length, slips: payslipRaw.slips.length })}.`)
}
const slipsByPerson = new Map<string, any[]>()
for (const raw of payslipRaw.slips) {
  const person = personById.get(String(raw.person_id))
  const contract = contractById.get(String(raw.contract_id))
  if (!person || !contract) throw new HarnessError('DATABASE', `CEMO payslip lacks stage-1 alias/contract mapping: ${JSON.stringify(raw)}.`)
  const lines = (raw.lines as Array<Record<string, any>>).map(line => ({
    ...line, alias: person.alias, contract: contract.contractRole, contract_code: contract.contractRole,
    contract_key: contract.contractKey, contract_id: contract.id, salary_row: contract.salaryRow,
  }))
  const slip = { ...raw, alias: person.alias, contract: contract.contractRole, contract_code: contract.contractRole,
    contract_key: contract.contractKey, contract_id: contract.id, salary_row: contract.salaryRow,
    job_title: contract.jobTitle, rate_jod_per_hour: contract.payRate, lines }
  slipsByPerson.set(person.alias, [...(slipsByPerson.get(person.alias) ?? []), slip])
}

const ssQuery = sql(`
  SELECT COALESCE(json_agg(json_build_object('person_id',p.id,'job_number',p.master_job_number,'ss_enrolled',p.ss_enrolled,
    'ss_registered_wage',p.ss_registered_wage::text,'ss_enrolled_from',p.ss_enrolled_from::text,'year_month',sa.year_month,
    'aggregated_days',sa.aggregated_days,'covered',sa.covered,'coverage_basis',sa.coverage_basis,'pot',sa.pot::text,
    'employee_share',sa.employee_share::text,'employer_share',sa.employer_share::text,'pot_warning',sa.pot_warning,
    'warning_reason_code_id',sa.warning_reason_code_id,'posting_payslip_id',sa.posting_payslip_id)
    ORDER BY p.master_job_number),'[]'::json)::text
  FROM ss_assessment sa JOIN person p ON p.id=sa.person_id
  WHERE sa.year_month='2026-07' AND sa.person_id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')
`, 'ss-assessment')
const ssAssessments = JSON.parse(ssQuery.result.trim()) as Array<Record<string, any>>
for (const row of ssAssessments) row.alias = personById.get(String(row.person_id))?.alias ?? null

const advancesQuery = sql(`
  SELECT COALESCE(json_agg(json_build_object(
    'alias',p.master_job_number,'job_number',p.master_job_number,'person_id',p.id,'advance_id',a.id,
    'requested_amount',a.requested_amount::text,'approved_amount',a.approved_amount::text,'advance_status',a.status,'recovery_status',a.recovery_status,
    'issue_date',a.issue_date::text,'first_due_period',btrim(a.first_due_period::text),'instalment_mode',a.instalment_mode,
    'instalment_count',a.instalment_count,'instalment_amount',a.instalment_amount::text,
    'installments',COALESCE((SELECT json_agg(json_build_object(
      'sequence',ai.sequence,'due_period',btrim(ai.due_period::text),'amount',ai.amount::text,
      'posted_payslip_line_id',ai.posted_payslip_line_id,'line_type',sl.line_type,'line_amount',sl.amount::text,
      'payslip_id',ps.id,'slip_contract_id',ps.employment_contract_id,'is_person_primary',ps.is_person_primary,
      'run_id',pr.id,'run_sequence',pr.sequence,'run_status',pr.status
    ) ORDER BY ai.sequence) FROM advance_installment ai LEFT JOIN payslip_line sl ON sl.id=ai.posted_payslip_line_id
      LEFT JOIN payslip ps ON ps.id=sl.payslip_id LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE ai.advance_id=a.id),'[]'::json)
  ) ORDER BY p.master_job_number,a.created_at,a.id),'[]'::json)::text
  FROM advance a JOIN person p ON p.id=a.person_id
  WHERE a.person_id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')
`, 'advance-installment-schedule')
const advanceSchedules = JSON.parse(advancesQuery.result.trim()) as Array<Record<string, any>>
for (const row of advanceSchedules) {
  row.alias = personById.get(String(row.person_id))?.alias ?? null
  row.installments = (row.installments as Array<Record<string, any>>).map(instalment => {
    const contract = contractById.get(String(instalment.slip_contract_id ?? ''))
    return { ...instalment, slip_contract: contract?.contractRole ?? null,
      slip_contract_key: contract?.contractKey ?? null, slip_salary_row: contract?.salaryRow ?? null }
  })
}

const allLines: Array<Record<string, any>> = []
const people = world.persons.map(person => {
  const contracts = (slipsByPerson.get(person.alias) ?? []).sort((a, b) => Number(b.is_person_primary) - Number(a.is_person_primary))
  const lines = contracts.flatMap(contract => contract.lines)
  const ss = ssAssessments.find(row => row.alias === person.alias)
  const personAdvances = advanceSchedules.filter(row => row.alias === person.alias)
  allLines.push(...lines)
  return {
    alias: person.alias, job_number: person.jobNumber, person_id: person.id, person_name: person.name,
    contract_count: contracts.length,
    gross: contracts.reduce((sum, row) => sum + Number(row.gross), 0).toFixed(4),
    deductions: contracts.reduce((sum, row) => sum + Number(row.deductions), 0).toFixed(4),
    net: contracts.reduce((sum, row) => sum + Number(row.net), 0).toFixed(4),
    ss_enrolled: Boolean(ss?.ss_enrolled), ss_registered_wage: ss?.ss_registered_wage ?? '0',
    ss_employee_amount: ss?.employee_share ?? '0', ss_assessment: ss ?? null,
    advance_instalments: personAdvances,
    lines, contracts,
  }
})
const lineCount = allLines.length
const payslipDocument = {
  database: snapshotDb, client: world.scope.client.name, site: world.scope.site.name, department: world.scope.department.name,
  period: '2026-07', run_id: runId, payroll_run_id: runId, run_status: 'completed',
  meta: { slip_granularity: 'one payslip per employment contract', payslip_count: payslipRaw.slips.length,
    people_count: people.length, unique_contract_count: new Set(payslipRaw.slips.map(row => row.contract_id)).size,
    line_count: lineCount, source: 'Read-only payslip and payslip_line readback from immutable _snap_computed; one audit computation; no close or payment actions.' },
  runs: payslipRaw.runs, people, lines: allLines, ss_assessments: ssAssessments, advance_schedules: advanceSchedules,
  sqlEvidence: [payslipQuery.path, ssQuery.path, advancesQuery.path],
}
const c07 = people.find(person => person.alias === 'C07')
const c07Readback = {
  database: snapshotDb, period: '2026-07', source: 'All July punch_pair rows for C07, including held/superseded history; times are Asia/Amman local time.',
  contracts: (c07?.contracts ?? []).map((contract: any) => ({ contract: contract.contract, contractKey: contract.contract_key,
    salaryRow: contract.salary_row, contractId: contract.contract_id, rateJodPerHour: contract.rate_jod_per_hour })),
  segments: pairSegments,
  sqlEvidence: [attendanceQuery.path],
}

const systemDir = path.join(config.runDir, 'system')
const dataDir = path.join(config.runDir, 'data')
mkdirSync(systemDir, { recursive: true, mode: 0o700 })
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(systemDir, 'attendance.json'), `${JSON.stringify(attendanceDocument, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(systemDir, 'payslips.json'), `${JSON.stringify(payslipDocument, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(dataDir, 'stage2-c07-full-import-segments.json'), `${JSON.stringify(c07Readback, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: snapshotDb, attendanceRecords: records.length, classificationRecords: attendanceDocument.classification_records,
  activeAndHistoricalC07Segments: pairSegments.length, payslipCount: payslipRaw.slips.length, people: people.length,
  contractCount: payslipDocument.meta.unique_contract_count, lineCount, socialSecurityAssessments: ssAssessments.filter(row => row.ss_enrolled).length,
  socialSecurityAmount: ssAssessments.reduce((sum, row) => sum + Number(row.employee_share ?? 0), 0).toFixed(2),
  julyAdvanceInstallments: advanceSchedules.flatMap(row => row.installments).filter((row: any) => row.due_period === '2026-07').length,
  sqlEvidence: payslipDocument.sqlEvidence })}\n`)
