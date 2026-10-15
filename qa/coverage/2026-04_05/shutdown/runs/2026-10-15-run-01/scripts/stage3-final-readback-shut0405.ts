import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage-3 final readback requires the guarded database and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string; period_start: string; period_end: string }
}
const org = JSON.parse(readFileSync(path.join(runDir, 'system/org.json'), 'utf8')) as {
  organization: { site: { id: string }; department: { id: string } }
}
const paymentReport = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-p2-payment-version.json'), 'utf8')) as {
  database: string; cycleId: string; ready: boolean; finalReadback: { paymentRun: { id: string; sequence: number; status: string; frozen: boolean }; slipCount: number }
}
const initialPayslips = JSON.parse(readFileSync(path.join(runDir, 'system/payslips.json'), 'utf8')) as {
  database: string; cycleId: string; sequence: number; run: Record<string, any>; slips: Array<Record<string, any>>; halves: Array<Record<string, any>>
}
const settlementReport = JSON.parse(readFileSync(path.join(runDir, 'system/settlements.json'), 'utf8')) as {
  database: string; cycleId: string; settlementReadback: { settlementCount: number; settledCount: number; rows: Array<Record<string, any>> }
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const siteId = org.organization.site.id.replaceAll("'", "''")
const departmentId = org.organization.department.id.replaceAll("'", "''")
const peopleIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
if (world.people.length !== 41 || paymentReport.database !== config.expectedDb || paymentReport.cycleId !== world.cycle.id
  || paymentReport.ready !== true || paymentReport.finalReadback.paymentRun.status !== 'frozen'
  || paymentReport.finalReadback.paymentRun.frozen !== true || paymentReport.finalReadback.slipCount !== 85
  || initialPayslips.database !== config.expectedDb || initialPayslips.cycleId !== world.cycle.id || initialPayslips.slips.length !== 85
  || settlementReport.database !== config.expectedDb || settlementReport.cycleId !== world.cycle.id
  || settlementReport.settlementReadback.settlementCount !== 41 || settlementReport.settlementReadback.settledCount !== 41) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 final readback requires a frozen 85-slip payment version and 41 settled persons: ${JSON.stringify({
    people: world.people.length, payment: paymentReport.finalReadback, paymentReady: paymentReport.ready,
    slips: initialPayslips.slips.length, settlements: settlementReport.settlementReadback.settlementCount,
    settled: settlementReport.settlementReadback.settledCount,
  })}.`)
}
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',coalesce((SELECT json_agg(json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status,
      'frozen',r.frozen,'payCycleId',r.pay_cycle_id,'startedAt',r.started_at,'computedAt',r.computed_at) ORDER BY r.started_at,r.sequence)
      FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),'[]'::json),
    'attendanceRecords',coalesce((SELECT json_agg(json_build_object('recordId',ar.id,'attendanceRecordIds',json_build_array(ar.id),
      'personId',p.id,'jobNumber',p.master_job_number,'contractId',ec.id,'date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,
      'payableSeconds',ar.payable_seconds,'sourceFlag',ar.source_flag,'outOfRoster',ar.out_of_roster,
      'outOfRosterAcceptedBy',ar.out_of_roster_accepted_by,'outOfRosterAcceptedAt',ar.out_of_roster_accepted_at,
      'voidedByReattribution',ar.voided_by_reattribution,'classificationId',dc.id,
      'classification',CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object(
        'rosterSeconds',dc.roster_seconds,'rosterDayKind',dc.roster_day_kind,'actualSeconds',dc.actual_seconds,
        'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,'restDaySeconds',dc.rest_day_seconds,
        'holidaySeconds',dc.holiday_seconds,'phAllowanceSeconds',dc.ph_allowance_seconds,
        'authorizedOvertimeSeconds',dc.authorised_overtime_seconds,'unauthorizedOvertimeSeconds',dc.unauthorised_overtime_seconds,
        'classificationSource',dc.classification_source,'resolvedMultipliers',dc.resolved_multipliers,
        'ruleSetId',dc.rule_set_id,'ruleSetVersion',dc.rule_set_version,'traceId',dc.trace_id,
        'computedByRunId',dc.computed_by_run_id,'qualifiesAsWorkedDay',dc.qualifies_as_worked_day,
        'classificationRun',CASE WHEN cr.id IS NULL THEN NULL ELSE json_build_object('scopeKind',cr.scope_kind,'scopeRef',cr.scope_ref,
          'triggerKind',cr.trigger_kind,'status',cr.status,'recordCount',cr.record_count,'changedCount',cr.changed_count,
          'unchangedCount',cr.unchanged_count,'haltedCount',cr.halted_count,'startedAt',cr.started_at,'finishedAt',cr.finished_at) END
      ) END) ORDER BY p.master_job_number,ar.entry_date,ec.id)
      FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
        LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id LEFT JOIN classification_run cr ON cr.id=dc.computed_by_run_id
      WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}' AND ar.person_id IN (${peopleIds})
        AND ar.entry_date BETWEEN DATE '${world.cycle.period_start}' AND DATE '${world.cycle.period_end}' AND NOT ar.voided_by_reattribution),'[]'::json),
    'attendanceCount',(SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}'
      AND ar.person_id IN (${peopleIds}) AND ar.entry_date BETWEEN DATE '${world.cycle.period_start}' AND DATE '${world.cycle.period_end}'
      AND NOT ar.voided_by_reattribution),
    'settlementCount',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'),
    'settledCount',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}' AND status='settled'))::text
`, { name: 'stage3-shut0405-final-attendance-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; runs: Array<Record<string, any>>; attendanceRecords: Array<Record<string, any>>; attendanceCount: number
  settlementCount: number; settledCount: number
}
if (readback.database !== config.expectedDb || readback.attendanceCount !== readback.attendanceRecords.length
  || readback.attendanceCount !== 640 || readback.attendanceRecords.some(row => row.classification === null)
  || readback.runs.length !== 4 || readback.runs.filter(row => row.versionKind === 'audit').length !== 3
  || readback.runs.filter(row => row.versionKind === 'payment' && row.status === 'frozen' && row.frozen === true).length !== 1
  || readback.settlementCount !== 41 || readback.settledCount !== 41) {
  throw new HarnessError('DATABASE', `SHUT0405 final readback count mismatch: ${JSON.stringify({ database: readback.database,
    attendanceCount: readback.attendanceCount, records: readback.attendanceRecords.length,
    missingClassifications: readback.attendanceRecords.filter(row => row.classification === null).length,
    runs: readback.runs, settlementCount: readback.settlementCount, settledCount: readback.settledCount })}.`)
}
const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
const records = readback.attendanceRecords.map(row => {
  const c = row.classification as Record<string, any>
  const payroll = { regular_seconds: Number(c.basicSeconds ?? 0), basic_seconds: Number(c.basicSeconds ?? 0),
    overtime_seconds: Number(c.overtimeSeconds ?? 0), ot_seconds: Number(c.overtimeSeconds ?? 0),
    ot_holiday_seconds: 0, rest_day_seconds: Number(c.restDaySeconds ?? 0), holiday_seconds: Number(c.holidaySeconds ?? 0),
    authorized_overtime_seconds: Number(c.authorizedOvertimeSeconds ?? 0), unauthorized_overtime_seconds: Number(c.unauthorizedOvertimeSeconds ?? 0) }
  return { ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped',
    record_ids: row.attendanceRecordIds, classification_ids: row.classificationId ? [row.classificationId] : [],
    payroll_classification: payroll,
    classification: { ...c, ...payroll } }
})
const totals = records.reduce((sum, row) => ({
  attendanceRows: sum.attendanceRows + 1,
  actualSeconds: sum.actualSeconds + Number((row.classification as Record<string, any>).actualSeconds ?? 0),
  basicSeconds: sum.basicSeconds + Number((row.classification as Record<string, any>).basicSeconds ?? 0),
  overtimeSeconds: sum.overtimeSeconds + Number((row.classification as Record<string, any>).overtimeSeconds ?? 0),
  authorizedOvertimeSeconds: sum.authorizedOvertimeSeconds + Number((row.classification as Record<string, any>).authorized_overtime_seconds ?? 0),
  unauthorizedOvertimeSeconds: sum.unauthorizedOvertimeSeconds + Number((row.classification as Record<string, any>).unauthorized_overtime_seconds ?? 0),
  restDaySeconds: sum.restDaySeconds + Number((row.classification as Record<string, any>).rest_day_seconds ?? 0),
  holidaySeconds: sum.holidaySeconds + Number((row.classification as Record<string, any>).holiday_seconds ?? 0),
}), { attendanceRows: 0, actualSeconds: 0, basicSeconds: 0, overtimeSeconds: 0, authorizedOvertimeSeconds: 0,
  unauthorizedOvertimeSeconds: 0, restDaySeconds: 0, holidaySeconds: 0 })
const runs = readback.runs
const attendanceSystem = { database: config.expectedDb, cycleId: world.cycle.id,
  period: `${world.cycle.period_start}/${world.cycle.period_end}`,
  meta: { source: 'persisted attendance_record + day_classification readback', payroll_computation_status: 'payment version sequence 1 frozen; audit sequence 3 completed',
    payroll_run_ids: runs.map(row => row.id), billing_scope: 'payroll-only; no A-4/B-1 work package or billing run in this lane.' },
  totals: { ...totals, actualHours: totals.actualSeconds / 3600, basicHours: totals.basicSeconds / 3600,
    overtimeHours: totals.overtimeSeconds / 3600, authorizedOvertimeHours: totals.authorizedOvertimeSeconds / 3600,
    unauthorizedOvertimeHours: totals.unauthorizedOvertimeSeconds / 3600,
    restDayHours: totals.restDaySeconds / 3600, holidayHours: totals.holidaySeconds / 3600 },
  classSourceCounts: { records: records.length, classified: records.length, unclassified: 0 }, records, sqlEvidence: raw.path }

const settlementRows = settlementReport.settlementReadback.rows as Array<Record<string, any>>
const normalizedSettlements = settlementRows.map(row => ({ ...row, person_id: row.personId,
  advances_recovered: row.advancesRecovered, income_tax: row.tax, other_deductions: row.settlementComponents,
  net_payable: row.netPayable, lines: (row.lines as Array<Record<string, any>>).map(line => ({ ...line,
    line_type: line.lineType, hour_class: line.hourClass, quantity_seconds: line.quantitySeconds,
    rule_id: line.ruleId, settlement_category: line.category })) }))
const settlementSystem = { ...settlementReport, settlements: normalizedSettlements,
  source: 'P-12 action outcomes plus read-only settlement/payment_instruction and linked payslip_line readback',
  settlementRows: normalizedSettlements, sqlEvidence: settlementReport.settlementSqlEvidence }
const payslipLines = initialPayslips.slips.flatMap(slip => (slip.lines as Array<Record<string, any>>).map(line => ({
  ...line, line_type: line.lineType, hour_class: line.hourClass, quantity_seconds: line.quantitySeconds,
  unit_rate: line.unitRate, exact_amount: line.exactAmount, adjustment_status: line.adjustmentStatus,
  settlement_category: line.settlementCategory, payslip_id: slip.payslipId, alias: slip.alias,
})))
const normalizedPeople = initialPayslips.slips.map(slip => ({ alias: slip.alias, person_id: slip.personId, payslip_id: slip.payslipId,
  contract_id: slip.contractId, period: slip.period, period_ref: slip.period, status: slip.status,
  gross: slip.gross, deductions: slip.deductions, net: slip.net, payslip_line_ids: (slip.lines as Array<Record<string, any>>).map(line => line.id),
  lines: (slip.lines as Array<Record<string, any>>).map(line => ({ ...line, line_type: line.lineType, hour_class: line.hourClass,
    quantity_seconds: line.quantitySeconds, unit_rate: line.unitRate, exact_amount: line.exactAmount,
    adjustment_status: line.adjustmentStatus, settlement_category: line.settlementCategory, payslip_id: slip.payslipId })) }))
const payslipsForCompare = { ...initialPayslips,
  meta: { source: 'frozen P-2 payment sequence 1; 85 slips across both free-date halves', payroll_run_ids: [paymentReport.finalReadback.paymentRun.id] },
  people: normalizedPeople, lines: payslipLines, settlements: normalizedSettlements }
const bridgeAliases = ['S113','S273','S292']
const bridgeReadbacks = bridgeAliases.map(alias => {
  const person = world.people.find(row => row.alias === alias)!
  const slips = initialPayslips.slips.filter(row => row.alias === alias).map(row => ({ period: row.period, status: row.status,
    contractId: row.contractId, gross: row.gross, net: row.net,
    payableLines: (row.lines as Array<Record<string, any>>).filter(line => line.payable === true).map(line => ({ lineType: line.lineType,
      hourClass: line.hourClass, quantitySeconds: line.quantitySeconds, amount: line.amount, ruleId: line.ruleId,
      ruleSetId: line.ruleSetId, ruleSetVersion: line.ruleSetVersion })) }))
  const settlement = normalizedSettlements.find(row => row.alias === alias) ?? null
  return { alias, jobNumber: person.masterJobNumber, cycleParticipantRouting: 'على_راتبه', slips,
    p12Settlement: settlement, transferTarget: null,
    observed: 'priced and settled as a positive cycle payment instruction; no transfer/target monthly payroll line was observed.' }
})
const stage3 = { database: config.expectedDb, cycleId: world.cycle.id, runs, paymentRun: paymentReport.finalReadback.paymentRun,
  attendanceRows: records.length, attendanceTotals: attendanceSystem.totals, settlementCount: settlementRows.length,
  settledCount: settlementRows.filter(row => row.status === 'settled').length, bridgeReadbacks, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/attendance.json'), `${JSON.stringify(attendanceSystem, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(payslipsForCompare, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/settlements.json'), `${JSON.stringify(settlementSystem, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'data/stage3-final-readback.json'), `${JSON.stringify(stage3, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: stage3.database, runs: stage3.runs, paymentRun: stage3.paymentRun,
  attendanceRows: stage3.attendanceRows, attendanceTotals: stage3.attendanceTotals, settlementCount: stage3.settlementCount,
  settledCount: stage3.settledCount, bridgeReadbacks, sqlEvidence: raw.path })}\n`)
