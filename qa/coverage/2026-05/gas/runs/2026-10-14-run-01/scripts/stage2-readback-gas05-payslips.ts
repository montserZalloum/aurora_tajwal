import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const snapshotDb = 'tajwal_qa_gas05_202605_snap_computed'
if (config.expectedDb !== snapshotDb || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', `GAS05 payslip readback requires ${snapshotDb} with guarded 3620/4793 configuration.`)
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; name: string }; department: { id: string; name: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; name: string }>
  contracts: Array<{ id: string; alias: string; contractKey: string; contractRole: string; salaryRow: number; payRate: string; jobTitle: string; isPrimary: boolean }>
}
const run = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gas05-p2-run.json'), 'utf8')) as {
  database: string; persistedRunCount: number; runs: Array<{ id: string; status: string; sequence: number }>; payslipCount: number
}
if (run.database !== 'tajwal_qa_gas05_202605' || run.persistedRunCount !== 1 || run.runs.length !== 1 || run.payslipCount !== 17) {
  throw new HarnessError('CONFIGURATION', 'Payslip readback requires the single May P-2 run with 12 contract slips.')
}
const runId = run.runs[0]!.id.replaceAll("'", "''")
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
        'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,'ruleSetVersion',pl.rule_set_version,'traceId',pl.trace_id,'sequence',pl.sequence)
        ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
    WHERE ps.payroll_run_id='${runId}' AND ec.site_id='${siteId}'
  )
  SELECT json_build_object('database',current_database(),'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,
      'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM this_run),'[]'::json),
    'slips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,'jobNumber',job_number,
      'contractId',employment_contract_id,'isPersonPrimary',is_person_primary,'contractPrimary',is_primary,'deviceWorkCode',device_work_code,
      'contractStart',effective_from::text,'contractEnd',effective_to::text,'status',status,'haltReason',halt_reason,
      'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines) ORDER BY job_number,is_primary DESC,employment_contract_id) FROM slips),'[]'::json),
    'ssAssessments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'ssEnrolled',p.ss_enrolled,
      'registeredWage',p.ss_registered_wage::text,'yearMonth',sa.year_month,'aggregatedDays',sa.aggregated_days,'covered',sa.covered,
      'coverageBasis',sa.coverage_basis,'pot',sa.pot::text,'employeeShare',sa.employee_share::text,'employerShare',sa.employer_share::text,
      'potWarning',sa.pot_warning,'warningReasonCodeId',sa.warning_reason_code_id,'postingPayslipId',sa.posting_payslip_id)
      ORDER BY p.master_job_number) FROM ss_assessment sa JOIN person p ON p.id=sa.person_id
      WHERE sa.year_month='2026-05' AND p.id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')),'[]'::json),
    'advances',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'personId',p.id,'advanceId',a.id,
      'requestedAmount',a.requested_amount::text,'approvedAmount',a.approved_amount::text,'status',a.status,'recoveryStatus',a.recovery_status,
      'issueDate',a.issue_date::text,'firstDuePeriod',btrim(a.first_due_period::text),'installmentMode',a.instalment_mode,
      'installmentCount',a.instalment_count,'installmentAmount',a.instalment_amount::text,
      'installments',COALESCE((SELECT json_agg(json_build_object('sequence',ai.sequence,'duePeriod',btrim(ai.due_period::text),
        'amount',ai.amount::text,'postedPayslipLineId',ai.posted_payslip_line_id,'lineType',pl.line_type,'lineAmount',pl.amount::text,
        'payslipId',ps.id,'slipContractId',ps.employment_contract_id,'isPersonPrimary',ps.is_person_primary,'runId',pr.id,'runStatus',pr.status)
        ORDER BY ai.sequence) FROM advance_installment ai LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
        LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE ai.advance_id=a.id),'[]'::json)
      ) ORDER BY p.master_job_number,a.created_at,a.id) FROM advance a JOIN person p ON p.id=a.person_id
      WHERE a.person_id IN (SELECT person_id FROM employment_contract WHERE site_id='${siteId}')),'[]'::json)
  )::text
`, { name: 'stage2-gas05-payslip-ss-advance-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; runs: Array<Record<string, any>>; slips: Array<Record<string, any>>;
  ssAssessments: Array<Record<string, any>>; advances: Array<Record<string, any>> }
if (readback.database !== snapshotDb || readback.runs.length !== 1 || readback.slips.length !== 17) {
  throw new HarnessError('DATABASE', `GAS05 payslip readback expected one run / 17 contract slips: ${JSON.stringify({ db: readback.database, runs: readback.runs.length, slips: readback.slips.length })}.`)
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const slips = readback.slips.map(rawSlip => {
  const person = personById.get(rawSlip.personId)
  const contract = contractById.get(rawSlip.contractId)
  if (!person || !contract) throw new HarnessError('DATABASE', `Payslip does not map to the accepted world: ${JSON.stringify(rawSlip)}.`)
  return { ...rawSlip, alias: person.alias, personName: person.name, contractKey: contract.contractKey, contractRole: contract.contractRole,
    salaryRow: contract.salaryRow, rateJodPerHour: contract.payRate,
    lines: (rawSlip.lines as Array<Record<string, any>>).map(line => ({ ...line, alias: person.alias, contractKey: contract.contractKey,
      contractRole: contract.contractRole, salaryRow: contract.salaryRow })) }
})
const grouped = new Map<string, typeof slips>()
for (const slip of slips) grouped.set(slip.alias, [...(grouped.get(slip.alias) ?? []), slip])
const perPerson = [...grouped.entries()].map(([alias, rows]) => ({ alias, personName: rows[0]?.personName, slipCount: rows.length,
  gross: rows.reduce((sum, row) => sum + Number(row.gross), 0).toFixed(4),
  deductions: rows.reduce((sum, row) => sum + Number(row.deductions), 0).toFixed(4),
  net: rows.reduce((sum, row) => sum + Number(row.net), 0).toFixed(4),
  ssEmployee: rows.reduce((sum, row) => sum + (row.lines as Array<Record<string, any>>).filter(line => line.lineType === 'ss_employee').reduce((total, line) => total + Number(line.amount ?? 0), 0), 0).toFixed(4),
  advances: rows.reduce((sum, row) => sum + (row.lines as Array<Record<string, any>>).filter(line => /advance|loan/i.test(String(line.lineType))).reduce((total, line) => total + Number(line.amount ?? 0), 0), 0).toFixed(4),
  inv12: rows.reduce((sum, row) => sum + Number(row.net), 0) >= 0 ? 'nonnegative_person_sum' : 'negative_person_sum' })).sort((a, b) => a.alias.localeCompare(b.alias))
const ss = readback.ssAssessments.map(row => ({ ...row, alias: personById.get(row.personId)?.alias ?? null,
  postingSlip: slips.find(slip => slip.payslipId === row.postingPayslipId) ? {
    contractId: slips.find(slip => slip.payslipId === row.postingPayslipId)!.contractId,
    contractKey: slips.find(slip => slip.payslipId === row.postingPayslipId)!.contractKey,
    salaryRow: slips.find(slip => slip.payslipId === row.postingPayslipId)!.salaryRow,
    isPersonPrimary: slips.find(slip => slip.payslipId === row.postingPayslipId)!.isPersonPrimary,
  } : null }))
const adv = readback.advances.map(row => ({ ...row, alias: personById.get(row.personId)?.alias ?? null,
  installments: (row.installments as Array<Record<string, any>>).map(i => ({ ...i,
    contractKey: slips.find(slip => slip.payslipId === i.payslipId)?.contractKey ?? null,
    salaryRow: slips.find(slip => slip.payslipId === i.payslipId)?.salaryRow ?? null })) }))
const mayRecoveryRows = adv.flatMap(row => row.installments as Array<Record<string, any>>).filter(row => row.duePeriod === '2026-05')
const mayRecovery = mayRecoveryRows.reduce((sum, row) => sum + Number(row.amount), 0)
const system = { database: snapshotDb, period: '2026-05', run: readback.runs[0], slipGranularity: 'one persisted slip per employment contract',
  slipCount: slips.length, slips, perPerson, socialSecurity: ss, advances: adv, MayScheduledAdvanceRecovery: mayRecovery,
  readbackNotes: { socialSecurityExpectedOncePerPerson: ['G01', 'G03', 'G04', 'G07', 'G08', 'G09', 'G10', 'G15', 'G16', 'G17'].map(alias => ({ alias, expectedEmployeeShare: '21.7500' })),
    ssPostingOnPrimary: ss.map(row => ({ alias: row.alias, postingSlip: row.postingSlip, employeeShare: row.employeeShare, pot: row.pot, registeredWage: row.registeredWage, potWarning: row.potWarning })),
    advanceExpectedMayRecovery: '570.0000', advanceRecoveryBindings: mayRecoveryRows.map(row => ({ amount: row.amount, lineType: row.lineType,
      payslipId: row.payslipId, contractKey: row.contractKey, salaryRow: row.salaryRow, isPersonPrimary: row.isPersonPrimary, runStatus: row.runStatus })) },
  sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(system, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: system.database, slipCount: slips.length, personCount: perPerson.length,
  ssCount: ss.length, advanceCount: adv.length, MayScheduledAdvanceRecovery: mayRecovery, sqlEvidence: raw.path })}\n`)
