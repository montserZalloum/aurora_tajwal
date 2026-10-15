import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 final readback requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>
  cycle: { id: string; period_start: string; period_end: string }
}
const org = JSON.parse(readFileSync(path.join(runDir, 'system/org.json'), 'utf8')) as {
  organization: { site: { id: string }; department: { id: string } }
}
const p2 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq2-run.json'), 'utf8')) as {
  database: string; sequence2Run: { id: string; sequence: number; status: string } | null; sequence2SlipCount: number
  bothHalvesPriced: boolean; sequence2HaltedPayslips: unknown[]
}
const p2Payment = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-payment-run.json'), 'utf8')) as {
  database: string; runs: Array<Record<string, unknown>>; paymentRun: Record<string, unknown> | null
  paymentSlipCount: number; cycleSettlementCount: number; stopReason: string | null
}
const p12 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p12-settlements-ui.json'), 'utf8')) as {
  database: string; state: string; completedCount: number; attemptedCount: number; results: Array<Record<string, any>>
}
const payslips = JSON.parse(readFileSync(path.join(runDir, 'system/payslips.json'), 'utf8')) as {
  database: string; cycleId: string; sequence: number; run: Record<string, any> | null
  slips: Array<Record<string, any>>; p7Sequence2Lines: Array<Record<string, any>>
}
if (world.people.length !== 41 || org.organization.site.id === '' || p2.database !== config.expectedDb
  || p2.sequence2Run?.sequence !== 2 || p2.sequence2Run.status !== 'completed' || !p2.bothHalvesPriced
  || p2.sequence2SlipCount !== 73 || p2.sequence2HaltedPayslips.length || p2Payment.database !== config.expectedDb
  || p2Payment.paymentRun !== null || p2Payment.paymentSlipCount !== 0 || p2Payment.cycleSettlementCount !== 0
  || p12.database !== config.expectedDb || p12.completedCount !== 0 || p12.attemptedCount !== 1
  || payslips.database !== config.expectedDb || payslips.cycleId !== world.cycle.id || payslips.sequence !== 2) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 final readback inputs do not prove the completed audit sequence and recorded settlement refusal.')
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const siteId = org.organization.site.id.replaceAll("'", "''")
const departmentId = org.organization.department.id.replaceAll("'", "''")
const peopleIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,
      'status',r.status,'frozen',r.frozen,'payCycleId',r.pay_cycle_id,'startedAt',r.started_at,'computedAt',r.computed_at)
      ORDER BY r.sequence,r.started_at) FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),'[]'::json),
    'attendanceRecords',COALESCE((SELECT json_agg(json_build_object('recordId',ar.id,'attendanceRecordIds',json_build_array(ar.id),
      'personId',p.id,'jobNumber',p.master_job_number,'contractId',ec.id,'date',ar.entry_date::text,
      'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'sourceFlag',ar.source_flag,
      'outOfRoster',ar.out_of_roster,'outOfRosterAcceptedBy',ar.out_of_roster_accepted_by,
      'outOfRosterAcceptedAt',ar.out_of_roster_accepted_at,'voidedByReattribution',ar.voided_by_reattribution,
      'classificationId',dc.id,'classification',CASE WHEN dc.id IS NULL THEN NULL ELSE json_build_object(
        'rosterSeconds',dc.roster_seconds,'rosterDayKind',dc.roster_day_kind,'actualSeconds',dc.actual_seconds,
        'basicSeconds',dc.basic_seconds,'overtimeSeconds',dc.overtime_seconds,'restDaySeconds',dc.rest_day_seconds,
        'holidaySeconds',dc.holiday_seconds,'phAllowanceSeconds',dc.ph_allowance_seconds,
        'authorizedOvertimeSeconds',dc.authorised_overtime_seconds,'unauthorizedOvertimeSeconds',dc.unauthorised_overtime_seconds,
        'classificationSource',dc.classification_source,'resolvedMultipliers',dc.resolved_multipliers,
        'ruleSetId',dc.rule_set_id,'ruleSetVersion',dc.rule_set_version,'traceId',dc.trace_id,
        'computedByRunId',dc.computed_by_run_id,'qualifiesAsWorkedDay',dc.qualifies_as_worked_day,
        'classificationRun',CASE WHEN cr.id IS NULL THEN NULL ELSE json_build_object('scopeKind',cr.scope_kind,
          'scopeRef',cr.scope_ref,'triggerKind',cr.trigger_kind,'status',cr.status,'recordCount',cr.record_count,
          'changedCount',cr.changed_count,'unchangedCount',cr.unchanged_count,'haltedCount',cr.halted_count,
          'startedAt',cr.started_at,'finishedAt',cr.finished_at) END
      ) END) ORDER BY p.master_job_number,ar.entry_date,ec.id)
      FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
        LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id LEFT JOIN classification_run cr ON cr.id=dc.computed_by_run_id
      WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}' AND ar.person_id IN (${peopleIds})
        AND ar.entry_date BETWEEN DATE '${world.cycle.period_start}' AND DATE '${world.cycle.period_end}'
        AND NOT ar.voided_by_reattribution),'[]'::json),
    'attendanceCount',(SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}'
      AND ar.person_id IN (${peopleIds}) AND ar.entry_date BETWEEN DATE '${world.cycle.period_start}' AND DATE '${world.cycle.period_end}'
      AND NOT ar.voided_by_reattribution),
    'cycleSettlements',COALESCE((SELECT json_agg(json_build_object('id',s.id,'personId',s.person_id,'period',s.period_ref,
      'payslipIds',s.payslip_ids,'gross',s.gross::text,'deductions',s.deductions::text,'net',s.net::text,
      'netPayable',s.net_payable::text,'status',s.status,'settledAt',s.settled_at) ORDER BY s.person_id)
      FROM settlement s WHERE s.pay_cycle_id='${cycleId}'),'[]'::json),
    'cycleSettlementCount',(SELECT count(*)::int FROM settlement s WHERE s.pay_cycle_id='${cycleId}'),
    'bridgeTransferLines',COALESCE((SELECT json_agg(json_build_object('personId',ps.person_id,'lineId',pl.id,
      'lineType',pl.line_type,'amount',pl.amount::text,'ruleId',pl.rule_id,'payCycleId',pr.pay_cycle_id)
      ORDER BY ps.person_id,pl.sequence) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE pr.pay_cycle_id='${cycleId}'
        AND (pl.line_type::text ILIKE '%transfer%' OR pl.line_type::text ILIKE '%bridge%')),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-final-attendance-settlement-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; runs: Array<Record<string, any>>; attendanceRecords: Array<Record<string, any>>; attendanceCount: number
  cycleSettlements: Array<Record<string, any>>; cycleSettlementCount: number; bridgeTransferLines: Array<Record<string, any>>
}
if (readback.database !== config.expectedDb || readback.attendanceCount !== readback.attendanceRecords.length
  || readback.runs.length !== 2 || readback.cycleSettlementCount !== readback.cycleSettlements.length) {
  throw new HarnessError('DATABASE', `SHUT0405 final readback count mismatch: ${JSON.stringify({ database: readback.database,
    attendanceCount: readback.attendanceCount, attendanceRows: readback.attendanceRecords.length,
    runs: readback.runs.length, settlementCount: readback.cycleSettlementCount, settlements: readback.cycleSettlements.length })}.`)
}
const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
const records = readback.attendanceRecords.map(row => {
  const c = row.classification as Record<string, any> | null
  return { ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped', classification: c ? {
    ...c, basic_seconds: Number(c.basicSeconds ?? 0), regular_seconds: Number(c.basicSeconds ?? 0),
    overtime_seconds: Number(c.overtimeSeconds ?? 0), ot_seconds: Number(c.overtimeSeconds ?? 0),
    ot_holiday_seconds: 0, rest_day_seconds: Number(c.restDaySeconds ?? 0), holiday_seconds: Number(c.holidaySeconds ?? 0),
  } : null }
})
const classSums = records.reduce((sum, row) => ({
  attendanceRows: sum.attendanceRows + 1,
  actualSeconds: sum.actualSeconds + Number((row.classification as Record<string, any> | null)?.actualSeconds ?? 0),
  basicSeconds: sum.basicSeconds + Number((row.classification as Record<string, any> | null)?.basicSeconds ?? 0),
  overtimeSeconds: sum.overtimeSeconds + Number((row.classification as Record<string, any> | null)?.overtimeSeconds ?? 0),
  restDaySeconds: sum.restDaySeconds + Number((row.classification as Record<string, any> | null)?.restDaySeconds ?? 0),
  holidaySeconds: sum.holidaySeconds + Number((row.classification as Record<string, any> | null)?.holidaySeconds ?? 0),
  unauthorizedOvertimeSeconds: sum.unauthorizedOvertimeSeconds + Number((row.classification as Record<string, any> | null)?.unauthorizedOvertimeSeconds ?? 0),
}), { attendanceRows: 0, actualSeconds: 0, basicSeconds: 0, overtimeSeconds: 0, restDaySeconds: 0, holidaySeconds: 0, unauthorizedOvertimeSeconds: 0 })
const classificationMissing = records.filter(row => !row.classification).length
const meta = { source: 'persisted attendance_record + day_classification readback', payroll_computation_status: 'audit sequence 2 completed; payment version refused before run creation',
  payroll_run_ids: readback.runs.map(run => run.id), payroll_attempt_refusal: 'P-2 payment version refused 409 BlockingItems/unapproved_days: 12 unsigned daily sheets.',
  billing_scope: 'payroll-only; no A-4/B-1 work package or billing run in this lane.' }
const attendanceSystem = { database: config.expectedDb, cycleId: world.cycle.id,
  period: `${world.cycle.period_start}/${world.cycle.period_end}`, meta,
  totals: { ...classSums, actualHours: classSums.actualSeconds / 3600, basicHours: classSums.basicSeconds / 3600,
    overtimeHours: classSums.overtimeSeconds / 3600, restDayHours: classSums.restDaySeconds / 3600,
    holidayHours: classSums.holidaySeconds / 3600, unauthorizedOvertimeHours: classSums.unauthorizedOvertimeSeconds / 3600 },
  classSourceCounts: { records: records.length, classified: records.length - classificationMissing, unclassified: classificationMissing },
  records, sqlEvidence: raw.path }
const settlementByPerson = new Map(readback.cycleSettlements.map(row => [String(row.personId), row]))
const settlementRows = world.people.map(person => {
  const record = settlementByPerson.get(person.personId)
  return { alias: person.alias, person_id: person.personId, job_number: person.masterJobNumber,
    settlement: record ? { ...record, alias: person.alias } : null, status: record?.status ?? 'not_assembled' }
})
const bridgeAliases = ['S113', 'S273', 'S292']
const bridgeReadbacks = bridgeAliases.map(alias => {
  const person = world.people.find(row => row.alias === alias)!
  const slips = payslips.slips.filter(row => row.alias === alias).map(row => ({ period: row.period,
    status: row.status, gross: row.gross, payableLines: (row.lines as Array<Record<string, any>>).filter(line => line.payable === true)
      .map(line => ({ lineType: line.lineType, hourClass: line.hourClass, quantitySeconds: line.quantitySeconds,
        amount: line.amount, unitRate: line.unitRate, ruleId: line.ruleId, ruleSetId: line.ruleSetId, ruleSetVersion: line.ruleSetVersion })) }))
  return { alias, jobNumber: person.masterJobNumber, slips,
    p12Settlement: settlementRows.find(row => row.alias === alias)?.settlement ?? null,
    cycleTransferLines: readback.bridgeTransferLines.filter(line => line.personId === person.personId),
    transferTarget: null, p12ActionStatus: 'not_assembled — P-12 requires a frozen payment version; P-2 payment version was refused before creation.' }
})
const settlementSystem = { database: config.expectedDb, cycleId: world.cycle.id, source: 'read-only settlement/payroll_run DB readback',
  runs: readback.runs, paymentRunCreated: p2Payment.paymentRun !== null, p2PaymentRunRefusal: p2Payment.stopReason,
  p12FirstAttempt: p12.results[0], count: readback.cycleSettlementCount, settlements: settlementRows,
  bridgeAliases: bridgeReadbacks, transferLines: readback.bridgeTransferLines, sqlEvidence: raw.path }
const payslipLines = payslips.slips.flatMap(slip => (slip.lines as Array<Record<string, any>>).map(line => ({
  ...line, line_type: line.lineType, hour_class: line.hourClass, quantity_seconds: line.quantitySeconds,
  unit_rate: line.unitRate, exact_amount: line.exactAmount, adjustment_status: line.adjustmentStatus,
  settlement_category: line.settlementCategory, payslip_id: slip.payslipId, alias: slip.alias,
})))
const normalizedPeople = payslips.slips.map(slip => ({ alias: slip.alias, person_id: slip.personId, payslip_id: slip.payslipId,
  contract_id: slip.contractId, period: slip.period, status: slip.status, gross: slip.gross, deductions: slip.deductions, net: slip.net,
  lines: (slip.lines as Array<Record<string, any>>).map(line => ({ ...line, line_type: line.lineType, hour_class: line.hourClass,
    quantity_seconds: line.quantitySeconds, unit_rate: line.unitRate, exact_amount: line.exactAmount,
    adjustment_status: line.adjustmentStatus, settlement_category: line.settlementCategory, payslip_id: slip.payslipId })) }))
const payslipsForCompare = { ...payslips, meta: { source: 'P-2 audit sequence 2; 73 slips across both free-date halves', payroll_run_ids: [p2.sequence2Run.id] },
  people: normalizedPeople, lines: payslipLines, settlements: readback.cycleSettlements.map(row => ({
    ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped', person_id: row.personId,
  })) }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/attendance.json'), `${JSON.stringify(attendanceSystem, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/settlements.json'), `${JSON.stringify(settlementSystem, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify(payslipsForCompare, null, 2)}\n`, { mode: 0o600 })
const output = { database: config.expectedDb, cycleId: world.cycle.id, attendanceRows: records.length, classifiedRows: records.length - classificationMissing,
  attendanceTotals: attendanceSystem.totals, cycleRuns: readback.runs, cycleSettlements: readback.cycleSettlementCount,
  bridgeReadbacks, sqlEvidence: raw.path }
writeFileSync(path.join(runDir, 'data/stage2-shut0405-final-readback.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, attendanceRows: records.length, classifiedRows: records.length - classificationMissing,
  unclassifiedRows: classificationMissing, attendanceTotals: attendanceSystem.totals, cycleRuns: readback.runs,
  cycleSettlements: readback.cycleSettlementCount, bridgeReadbacks, sqlEvidence: raw.path })}\n`)
