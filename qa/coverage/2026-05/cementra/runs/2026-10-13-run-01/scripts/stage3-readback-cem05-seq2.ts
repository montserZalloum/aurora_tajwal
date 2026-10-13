import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const snapshotDb = 'tajwal_qa_cem05_202605'
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== snapshotDb || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CEM05 sequence-2 readback requires the guarded main database.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: string; site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; personId: string; jobNumber: string; contract: { contractId: string; startDate: string; endDate: string | null; hireDate: string | null; attendanceType: string; payRate: string; payRateKind: string }; socialSecurity: { enrolled: boolean; registeredWage: string }; advances: Array<Record<string, unknown>> }>
}
const p2Run = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage3-cem05-p2-sequence2.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; sequence: number; status: string }>; sequence2Run: { id: string; sequence: number; status: string } | null
}
if (p2Run.database !== 'tajwal_qa_cem05_202605' || p2Run.runs.length !== 2 || p2Run.sequence2Run?.sequence !== 2
  || p2Run.runs.find(run => run.sequence === 2)?.id !== p2Run.sequence2Run.id) {
  throw new HarnessError('CONFIGURATION', 'Sequence-2 readback needs exactly one completed sequence-1 and one persisted sequence-2 main-DB run.')
}
const esc = (value: string) => value.replaceAll("'", "''")
const siteId = esc(world.siteDepartment.siteId)
const departmentId = esc(world.siteDepartment.departmentId)
const people = new Map(world.persons.map(person => [person.personId, person]))
const contracts = new Map(world.persons.map(person => [person.contract.contractId, person]))
const inPeriod = `ar.site_id='${siteId}' AND ar.department_id='${departmentId}' AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution`

const attendanceQuery = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('record_id',ar.id,'attendance_record_ids',json_build_array(ar.id),
      'person_id',p.id,'job_number',p.master_job_number,'contract_id',ec.id,'date',ar.entry_date::text,
      'recorded_device_seconds',ar.device_seconds,'payable_seconds',ar.payable_seconds,'source_flag',ar.source_flag,
      'out_of_roster',ar.out_of_roster,'out_of_roster_accepted_by',actor.login,'out_of_roster_accepted_at',ar.out_of_roster_accepted_at,
      'voided_by_reattribution',ar.voided_by_reattribution,'punch_pair_id',ar.punch_pair_id,
      'classification_id',dc.id,'classification_ids',CASE WHEN dc.id IS NULL THEN '[]'::json ELSE json_build_array(dc.id) END,
      'classification',CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object('roster_seconds',dc.roster_seconds,'roster_day_kind',dc.roster_day_kind,
        'actual_seconds',dc.actual_seconds,'basic_seconds',dc.basic_seconds,'regular_seconds',dc.basic_seconds,'overtime_seconds',dc.overtime_seconds,
        'rest_day_seconds',dc.rest_day_seconds,'holiday_seconds',dc.holiday_seconds,'ph_allowance_seconds',dc.ph_allowance_seconds,
        'authorised_overtime_seconds',dc.authorised_overtime_seconds,'unauthorised_overtime_seconds',dc.unauthorised_overtime_seconds,
        'classification_source',dc.classification_source,'resolved_multipliers',dc.resolved_multipliers,'rule_set_id',dc.rule_set_id,
        'rule_set_version',dc.rule_set_version,'trace_id',dc.trace_id,'computed_by_run_id',dc.computed_by_run_id,'qualifies_as_worked_day',dc.qualifies_as_worked_day) END
    ) ORDER BY p.master_job_number,ar.entry_date),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
  LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id LEFT JOIN user_account actor ON actor.id=ar.out_of_roster_accepted_by
  WHERE ${inPeriod}
`, { name: 'stage3-cem05-attendance-day-classification-seq2', config })
const attendanceReadback = JSON.parse(attendanceQuery.result.trim()) as { database: string; records: Array<Record<string, any>> }
if (attendanceReadback.database !== snapshotDb) throw new HarnessError('DATABASE', `Attendance readback escaped the R2 working DB: ${attendanceReadback.database}.`)
const attendanceRecords = attendanceReadback.records.map(row => {
  const person = people.get(String(row.person_id))
  const contract = contracts.get(String(row.contract_id))
  if (!person || !contract) throw new HarnessError('DATABASE', `CEM05 attendance row lacks one-person/one-contract world mapping: ${JSON.stringify(row)}.`)
  return { ...row, alias: person.alias, contract_code: contract.contract.attendanceType, salary_row: undefined }
})
const attendanceDocument = { database: snapshotDb, period: '2026-05', client: world.scope.client, site: world.scope.site, department: world.scope.department,
  payroll_run_id: null, payroll_run_status: null, attendance_records: attendanceRecords.length,
  classification_records: attendanceRecords.filter(row => row.classification_id).length,
  source: 'Read-only attendance_record and day_classification rows after P-2 sequence 2; aliases and contract facts join to the accepted stage-1 world.',
  records: attendanceRecords, sqlEvidence: [attendanceQuery.path] }

const payslipQuery = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at FROM payroll_run r
    JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05')
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'version_kind',version_kind,'sequence',sequence,'status',status,'computed_at',computed_at,'started_at',started_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'slips',COALESCE((SELECT json_agg(json_build_object('payslip_id',ps.id,'person_id',p.id,'job_number',p.master_job_number,'person_name',p.name_ar,
      'contract_id',ps.employment_contract_id,'is_person_primary',ps.is_person_primary,'status',ps.status,'halt_reason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payroll_run_id',ps.payroll_run_id,
      'lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'payslip_id',pl.payslip_id,'line_type',pl.line_type,'hour_class',pl.hour_class,
        'quantity_seconds',pl.quantity_seconds,'quantity',pl.quantity::text,'quantity_hours',CASE WHEN pl.quantity_seconds IS NOT NULL THEN (pl.quantity_seconds::numeric/3600)::text ELSE pl.quantity::text END,
        'unit_rate',pl.unit_rate::text,'exact_amount',pl.exact_amount::text,'amount',pl.amount::text,'rule_id',pl.rule_id,'rule_set_id',pl.rule_set_id,
        'rule_set_version',pl.rule_set_version,'trace_id',pl.trace_id,'attendance_record_id',pl.attendance_record_id,'payable',pl.payable,
        'source_status',pl.source_status,'sequence',pl.sequence) ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id),'[]'::json))
      ORDER BY p.master_job_number) FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id
      JOIN employment_contract ec ON ec.id=ps.employment_contract_id WHERE ec.site_id='${siteId}' AND r.sequence=2),'[]'::json))::text
`, { name: 'stage3-cem05-payslip-lines-readback-seq2', config })
const payslipRaw = JSON.parse(payslipQuery.result.trim()) as { database: string; runs: Array<Record<string, any>>; slips: Array<Record<string, any>> }
if (payslipRaw.database !== snapshotDb || payslipRaw.runs.length !== p2Run.runs.length || payslipRaw.slips.length !== 60) {
  throw new HarnessError('DATABASE', `CEM05 sequence-2 payslip readback disagrees with the recorded runs: runs=${payslipRaw.runs.length}, slips=${payslipRaw.slips.length}.`)
}
const slipGroups = new Map<string, Array<Record<string, any>>>()
const allLines: Array<Record<string, any>> = []
for (const raw of payslipRaw.slips) {
  const person = people.get(String(raw.person_id))
  const contract = contracts.get(String(raw.contract_id))
  if (!person || !contract) throw new HarnessError('DATABASE', `CEM05 payslip lacks accepted world mapping: ${JSON.stringify(raw)}.`)
  const lines = (raw.lines as Array<Record<string, any>>).map(line => ({ ...line, alias: person.alias, contract_id: contract.contract.contractId,
    contract_key: contract.alias, payslip_id: raw.payslip_id }))
  allLines.push(...lines)
  const slip = { ...raw, alias: person.alias, contract_code: contract.contract.attendanceType, contract_key: contract.alias,
    contract_id: contract.contract.contractId, salary_row: null, job_title: contract.contract.attendanceType, rate_jod_per_hour: contract.contract.payRate, lines }
  slipGroups.set(person.alias, [...(slipGroups.get(person.alias) ?? []), slip])
}
const slipPeople = world.persons.map(person => {
  const slips = slipGroups.get(person.alias) ?? []
  const lines = slips.flatMap(slip => slip.lines)
  return { alias: person.alias, job_number: person.jobNumber, person_id: person.personId, payslip_id: slips[0]?.payslip_id ?? null,
    contract_count: slips.length, gross: slips.reduce((sum, slip) => sum + Number(slip.gross ?? 0), 0).toFixed(4),
    deductions: slips.reduce((sum, slip) => sum + Number(slip.deductions ?? 0), 0).toFixed(4), net: slips.reduce((sum, slip) => sum + Number(slip.net ?? 0), 0).toFixed(4),
    status: slips.map(slip => slip.status).join(',') || 'missing', halt_reason: slips.map(slip => slip.halt_reason).filter(Boolean).join('; ') || null,
    lines, contracts: slips }
})

const ssQuery = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('person_id',p.id,'job_number',p.master_job_number,'ss_enrolled',p.ss_enrolled,
    'ss_registered_wage',p.ss_registered_wage::text,'ss_enrolled_from',p.ss_enrolled_from::text,'year_month',sa.year_month,
    'aggregated_days',sa.aggregated_days,'covered',sa.covered,'coverage_basis',sa.coverage_basis,'pot',sa.pot::text,
    'employee_share',sa.employee_share::text,'employer_share',sa.employer_share::text,'pot_warning',sa.pot_warning,
    'warning_reason_code_id',sa.warning_reason_code_id,'posting_payslip_id',sa.posting_payslip_id) ORDER BY p.master_job_number),'[]'::json)::text
  FROM ss_assessment sa JOIN person p ON p.id=sa.person_id WHERE sa.year_month='2026-05'
    AND p.id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')
`, { name: 'stage3-cem05-ss-assessment-readback', config })
const ssAssessments = JSON.parse(ssQuery.result.trim()) as Array<Record<string, any>>
for (const row of ssAssessments) row.alias = people.get(String(row.person_id))?.alias ?? null

const advancesQuery = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('alias',p.master_job_number,'job_number',p.master_job_number,'person_id',p.id,'advance_id',a.id,
    'requested_amount',a.requested_amount::text,'approved_amount',a.approved_amount::text,'advance_status',a.status,'recovery_status',a.recovery_status,
    'issue_date',a.issue_date::text,'first_due_period',btrim(a.first_due_period::text),'instalment_mode',a.instalment_mode,'instalment_count',a.instalment_count,
    'instalment_amount',a.instalment_amount::text,'installments',COALESCE((SELECT json_agg(json_build_object('sequence',ai.sequence,'due_period',btrim(ai.due_period::text),
      'amount',ai.amount::text,'posted_payslip_line_id',ai.posted_payslip_line_id,'line_type',pl.line_type,'line_amount',pl.amount::text,
      'payslip_id',ps.id,'slip_contract_id',ps.employment_contract_id,'run_id',pr.id,'run_sequence',pr.sequence,'run_status',pr.status)
      ORDER BY ai.sequence) FROM advance_installment ai LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE ai.advance_id=a.id),'[]'::json)) ORDER BY p.master_job_number,a.created_at,a.id),'[]'::json)::text
  FROM advance a JOIN person p ON p.id=a.person_id WHERE p.id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')
`, { name: 'stage3-cem05-advance-installment-readback', config })
const advanceSchedules = JSON.parse(advancesQuery.result.trim()) as Array<Record<string, any>>
for (const row of advanceSchedules) {
  const alias = people.get(String(row.person_id))?.alias ?? null
  row.alias = alias
  row.installments = (row.installments as Array<Record<string, any>>).map(installment => ({ ...installment,
    contractAlias: contracts.get(String(installment.slip_contract_id ?? ''))?.alias ?? null }))
}
const taxQuery = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'legal_entity_id',legal_entity_id,'sequence',sequence,'lower',lower::text,
    'upper',upper::text,'rate',rate::text,'annual_exemption',annual_exemption::text,'source',source,'confirmed',confirmed,
    'valid_from',valid_from::text,'valid_to',valid_to::text) ORDER BY sequence),'[]'::json)::text
  FROM income_tax_bracket WHERE valid_from<=DATE '2026-05-31' AND (valid_to IS NULL OR valid_to>DATE '2026-05-01')
`, { name: 'stage3-cem05-jordan-tax-brackets-readback', config })
const taxBrackets = JSON.parse(taxQuery.result.trim()) as Array<Record<string, unknown>>

const latestRun = payslipRaw.runs.find(run => Number(run.sequence) === 2)
if (!latestRun || latestRun.id !== p2Run.sequence2Run?.id) throw new HarnessError('DATABASE', 'CEM05 sequence-2 payslip run id disagrees with the P-2 attempt readback.')
const runStatus = latestRun.status ?? null
const slipDocument = { database: snapshotDb, client: world.scope.client, site: world.scope.site, department: world.scope.department,
  period: '2026-05', run_id: latestRun.id, payroll_run_id: latestRun.id, run_status: runStatus,
  meta: { slip_granularity: 'one payslip per employment contract', payslip_count: payslipRaw.slips.length, people_count: slipPeople.length,
    unique_contract_count: new Set(payslipRaw.slips.map(slip => slip.contract_id)).size, line_count: allLines.length,
    source: 'Read-only P-2 sequence-2 audit run, payslip lines, SS assessments and advance schedules; no close or payment action.' },
  runs: payslipRaw.runs, people: slipPeople, lines: allLines, ss_assessments: ssAssessments, advance_schedules: advanceSchedules, tax_brackets: taxBrackets,
  sqlEvidence: [payslipQuery.path, ssQuery.path, advancesQuery.path, taxQuery.path] }
attendanceDocument.payroll_run_id = slipDocument.run_id
attendanceDocument.payroll_run_status = runStatus
attendanceDocument.meta = { source: attendanceDocument.source, expectedPeople: world.persons.length, attendanceRecords: attendanceRecords.length,
  classificationRecords: attendanceRecords.filter(row => row.classification_id).length,
  payroll_computation_status: runStatus, payroll_run_ids: payslipRaw.runs.map(run => run.id) }
const systemDir = path.join(config.runDir, 'system')
mkdirSync(systemDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(systemDir, 'attendance-r2-seq2.json'), `${JSON.stringify(attendanceDocument, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(systemDir, 'payslips-r2-seq2.json'), `${JSON.stringify(slipDocument, null, 2)}\n`, { mode: 0o600 })
const result = { database: snapshotDb, period: '2026-05', runCount: payslipRaw.runs.length, runStatus,
  attendanceRecords: attendanceRecords.length, classificationRecords: attendanceDocument.classification_records,
  payslipCount: payslipRaw.slips.length, people: slipPeople.length, lineCount: allLines.length,
  socialSecurityAssessments: ssAssessments.length, enrolledInSystem: ssAssessments.filter(row => row.ss_enrolled).length,
  advancePlans: advanceSchedules.length, advancePrincipal: advanceSchedules.reduce((sum, row) => sum + Number(row.approved_amount ?? row.requested_amount ?? 0), 0),
  mayDueInstallments: advanceSchedules.flatMap(row => row.installments as Array<Record<string, any>>).filter(row => row.due_period === '2026-05').length,
  taxBrackets: taxBrackets.length, haltedPayslips: payslipRaw.slips.filter(slip => slip.status === 'halted' || slip.halt_reason),
  sqlEvidence: slipDocument.sqlEvidence }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cem05-system-readback-summary.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
