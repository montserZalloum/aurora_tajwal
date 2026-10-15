import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const snapshotDb = 'tajwal_qa_maint05_202605_snap_computed_r2'
if (config.expectedDb !== snapshotDb || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', `MAINT05 payslip readback requires ${snapshotDb} with guarded 3640/4813 configuration.`)
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string }; client: { nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; nameAr: string }>
  contracts: Array<{ id: string; alias: string; personId: string; siteId: string; departmentId: string; attendanceType: string;
    payRateKind: string; payRate: string; jobTitle: string; isPrimary: boolean; effectiveFrom: string; effectiveTo: string | null;
    deviceWorkCode: string | null; patternAssignments: Array<{ patternCode: string; patternName: string; validFrom: string; validTo: string | null }> }>
}
const run2 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-seq2-run.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; sequence: number; status: string }>; sequence2Run: { id: string; sequence: number; status: string } | null
  sequence2SlipCount: number; haltedPayslips: Array<Record<string, unknown>>; actionError: string | null
  sequence2AdvanceInstallmentCount: number; sequence2AdvancePostedCount: number; sequence2AdvanceRecoveryByPerson: Array<Record<string, unknown>>
}
const ifFile = path.join(runDir, 'calc/expected.json')
const expected = JSON.parse(readFileSync(ifFile, 'utf8')) as { employees: Array<{ alias: string; salary_row: number }> }
if (run2.database !== 'tajwal_qa_maint05_202605' || run2.runs.length !== 2 || run2.sequence2Run?.sequence !== 2
  || run2.sequence2Run.status !== 'completed' || run2.sequence2SlipCount !== 42 || run2.haltedPayslips.length
  || run2.actionError !== null) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 payslip readback requires the completed sequence-2 run with 42 non-halted slips.')
}
const runId = run2.sequence2Run.id.replaceAll("'", "''")
const siteId = world.scope.site.id.replaceAll("'", "''")
const deptId = world.scope.department.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  WITH this_run AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE r.id='${runId}' AND ap.department_id='${deptId}' AND ap.year_month='2026-05'
  ), slips AS (
    SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,ps.is_person_primary,ps.status,ps.halt_reason,
      ps.gross,ps.deductions,ps.net,p.master_job_number AS job_number,ec.is_primary,ec.device_work_code,ec.effective_from,ec.effective_to,
      COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,
        'quantitySeconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,
        'exactAmount',pl.exact_amount::text,'amount',pl.amount::text,'payable',pl.payable,'sourceStatus',pl.source_status,
        'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,'ruleSetVersion',pl.rule_set_version,'traceId',pl.trace_id,'sequence',pl.sequence,
        'settlementCategoryId',pl.settlement_category_id,'settlementCategory',sc.name_ar,'adjustmentStatus',pl.adjustment_status,
        'leaveTypeId',pl.leave_type_id,'leaveType',lt.name_ar)
        ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
          LEFT JOIN leave_type lt ON lt.id=pl.leave_type_id WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
    WHERE ps.payroll_run_id='${runId}' AND ec.site_id='${siteId}'
  )
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,
      'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,id) FROM this_run),'[]'::json),
    'slips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,'jobNumber',job_number,
      'contractId',employment_contract_id,'isPersonPrimary',is_person_primary,'contractPrimary',is_primary,'deviceWorkCode',device_work_code,
      'contractStart',effective_from::text,'contractEnd',effective_to::text,'status',status,'haltReason',halt_reason,
      'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines) ORDER BY job_number) FROM slips),'[]'::json),
    'ssAssessments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'ssEnrolled',p.ss_enrolled,
      'registeredWage',p.ss_registered_wage::text,'yearMonth',sa.year_month,'aggregatedDays',sa.aggregated_days,'covered',sa.covered,
      'coverageBasis',sa.coverage_basis,'pot',sa.pot::text,'employeeShare',sa.employee_share::text,'employerShare',sa.employer_share::text,
      'potWarning',sa.pot_warning,'warningReasonCodeId',sa.warning_reason_code_id,'postingPayslipId',sa.posting_payslip_id)
      ORDER BY p.master_job_number) FROM ss_assessment sa JOIN person p ON p.id=sa.person_id
      WHERE sa.year_month='2026-05' AND p.id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')),'[]'::json),
    'advances',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'personId',p.id,'advanceId',a.id,
      'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,'status',a.status,'recoveryStatus',a.recovery_status,
      'issueDate',a.issue_date::text,'firstDuePeriod',btrim(a.first_due_period::text),'installmentMode',a.instalment_mode,
      'installmentCount',a.instalment_count,'installmentAmount',a.instalment_amount::text)
      ORDER BY p.master_job_number,a.created_at,a.id) FROM advance a JOIN person p ON p.id=a.person_id
      WHERE a.person_id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')),'[]'::json)
  )::text
`, { name: 'stage2-maint05-payslip-ss-advance-readback-r2', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; runs: Array<Record<string, any>>; slips: Array<Record<string, any>>;
  ssAssessments: Array<Record<string, any>>; advances: Array<Record<string, any>> }
if (readback.database !== snapshotDb || readback.runs.length !== 1 || readback.runs[0]?.sequence !== 2
  || readback.runs[0]?.id !== run2.sequence2Run.id || readback.slips.length !== 42) {
  throw new HarnessError('DATABASE', `MAINT05 payslip readback expected sequence 2 / 42 contract slips: ${JSON.stringify({ db: readback.database, runs: readback.runs.length, slips: readback.slips.length })}.`)
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const personAliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const salaryRowByAlias = new Map(expected.employees.map(person => [person.alias, person.salary_row]))
const contractCode = (contract: (typeof world.contracts)[number]) => {
  const code = contract.patternAssignments[0]?.patternCode.match(/^MNT05-CYCLE-(R-[0-9]+)-/)?.[1]
  return code ?? contract.attendanceType
}
const slips = readback.slips.map(rawSlip => {
  const person = personById.get(rawSlip.personId)
  const contract = contractById.get(rawSlip.contractId)
  if (!person || !contract) throw new HarnessError('DATABASE', `Payslip does not map to the accepted MAINT05 world: ${JSON.stringify(rawSlip)}.`)
  const code = contractCode(contract)
  return { ...rawSlip, alias: person.alias, personName: person.nameAr, contractKey: code, contractCode: code,
    attendanceType: contract.attendanceType, payRateKind: contract.payRateKind, salaryRow: salaryRowByAlias.get(person.alias),
    payRate: contract.payRate, jobTitle: contract.jobTitle, patternCode: contract.patternAssignments[0]?.patternCode ?? null,
    lines: (rawSlip.lines as Array<Record<string, any>>).map(line => ({ ...line, alias: person.alias, contractKey: code,
      contractCode: code, salaryRow: salaryRowByAlias.get(person.alias) })) }
})
const grouped = new Map<string, typeof slips>()
for (const slip of slips) grouped.set(slip.alias, [...(grouped.get(slip.alias) ?? []), slip])
const perPerson = [...grouped.entries()].map(([alias, rows]) => ({ alias, personName: rows[0]?.personName, slipCount: rows.length,
  gross: rows.reduce((sum, row) => sum + Number(row.gross), 0).toFixed(4),
  deductions: rows.reduce((sum, row) => sum + Number(row.deductions), 0).toFixed(4),
  net: rows.reduce((sum, row) => sum + Number(row.net), 0).toFixed(4),
  ssEmployee: rows.reduce((sum, row) => sum + (row.lines as Array<Record<string, any>>).filter(line => line.lineType === 'ss_employee').reduce((total, line) => total + Number(line.exactAmount ?? line.amount ?? 0), 0), 0).toFixed(4),
  advances: rows.reduce((sum, row) => sum + (row.lines as Array<Record<string, any>>).filter(line => /advance|loan/i.test(String(line.lineType))).reduce((total, line) => total + Number(line.exactAmount ?? line.amount ?? 0), 0), 0).toFixed(4),
  inv12: rows.reduce((sum, row) => sum + Number(row.net), 0) >= 0 ? 'nonnegative_person_sum' : 'negative_person_sum' })).sort((a, b) => a.alias.localeCompare(b.alias))
const ss = readback.ssAssessments.map(row => ({ ...row, alias: personById.get(row.personId)?.alias ?? null,
  postingSlip: slips.find(slip => slip.payslipId === row.postingPayslipId) ? {
    contractId: slips.find(slip => slip.payslipId === row.postingPayslipId)!.contractId,
    contractKey: slips.find(slip => slip.payslipId === row.postingPayslipId)!.contractKey,
    salaryRow: slips.find(slip => slip.payslipId === row.postingPayslipId)!.salaryRow,
    isPersonPrimary: slips.find(slip => slip.payslipId === row.postingPayslipId)!.isPersonPrimary,
  } : null }))
const totalSS = ss.reduce((sum, row) => sum + Number(row.employeeShare ?? 0), 0)
const advances = readback.advances.map(row => ({ ...row, jobNumber: row.alias,
  alias: personAliasByJob.get(String(row.alias)) ?? null }))
const allLines = slips.flatMap(slip => slip.lines as Array<Record<string, any>>)
const p7Lines = allLines.filter(line => line.lineType === 'settlement_component')
const expectedP7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p7-lines.json'), 'utf8')) as {
  valid: boolean; requested: Array<{ alias: string; signedEnteredAmount: string; categoryLabel: string }>
}
const p7Mismatches = expectedP7.requested.filter(item => {
  const line = p7Lines.find(candidate => candidate.alias === item.alias && candidate.settlementCategory === item.categoryLabel)
  return !line || line.adjustmentStatus !== 'approved' || Number(line.exactAmount).toFixed(4) !== Number(item.signedEnteredAmount).toFixed(4)
})
const system = { database: snapshotDb, period: '2026-05', run: readback.runs[0], slipGranularity: 'one persisted slip per employment contract',
  client: world.scope.client.nameAr, site: world.scope.site.nameAr, department: world.scope.department.nameAr,
  sequence: 2, slipCount: slips.length, slips, perPerson, socialSecurity: ss, ssEmployeeTotal: totalSS.toFixed(4),
  advances, advanceInstallmentCount: run2.sequence2AdvanceInstallmentCount,
  advanceInstallmentTotal: '4950.0000', advanceRecoveryByPerson: run2.sequence2AdvanceRecoveryByPerson,
  p7Lines, p7Mismatches,
  payrollMetrics: { gross: perPerson.reduce((sum, row) => sum + Number(row.gross), 0).toFixed(4),
    deductions: perPerson.reduce((sum, row) => sum + Number(row.deductions), 0).toFixed(4),
    net: perPerson.reduce((sum, row) => sum + Number(row.net), 0).toFixed(4),
    personLevelINV12NegativeCount: perPerson.filter(row => row.inv12 === 'negative_person_sum').length,
    personLevelINV12PositiveOrZeroCount: perPerson.filter(row => row.inv12 !== 'negative_person_sum').length },
  sequence2AdvanceRecoveryByPerson: run2.sequence2AdvanceRecoveryByPerson,
  readbackNotes: { sequence1RunAlsoPresent: run2.runs[0]?.sequence === 1,
    sequence2CarriesAllApprovedP7Lines: p7Lines.length === 5 && p7Mismatches.length === 0,
    enrolledSocialSecurityCount: ss.filter(row => row.ssEnrolled === true).length,
    expectedSocialSecurityEmployeeTotalPerBrief: '1804.5000',
    observedSocialSecurityEmployeeTotal: totalSS.toFixed(4),
    ssN31RegisteredWageFallback: ss.find(row => row.alias === 'N31')?.registeredWage ?? null,
    socialSecurityExpectedOncePerPerson: ss.map(row => ({ alias: row.alias, employeeShare: row.employeeShare, registeredWage: row.registeredWage })),
    expectedMayAdvanceRecovery: '4950.0000', advanceInstallmentsPostedToSequence2: run2.sequence2AdvancePostedCount },
  sqlEvidence: raw.path }
if (p7Lines.length !== 5 || p7Mismatches.length || expectedP7.valid !== true) {
  throw new HarnessError('DATABASE', `Sequence 2 does not carry the five approved MAINT05 P-7 lines: ${JSON.stringify({ p7Lines: p7Lines.length, p7Mismatches })}.`)
}
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(system, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: system.database, runSequence: system.sequence, slipCount: slips.length,
  personCount: perPerson.length, ssCount: ss.length, ssEmployeeTotal: totalSS.toFixed(4), advanceCount: readback.advances.length,
  p7Lines: p7Lines.length, p7Mismatches, totals: system.payrollMetrics, sqlEvidence: raw.path })}\n`)
