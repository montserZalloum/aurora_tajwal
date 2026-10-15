import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const snapshotDb = 'tajwal_qa_maint05_202605_snap_computed_r2'
if (config.expectedDb !== snapshotDb || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', `MAINT05 attendance readback requires ${snapshotDb} with guarded 3640/4813 configuration.`)
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { id: string }; department: { id: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string; payRateKind: string; payRate: string; jobTitle: string;
    isPrimary: boolean; patternAssignments: Array<{ patternCode: string }> }>
}
const run2 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-seq2-run.json'), 'utf8')) as {
  database: string; sequence2Run: { id: string; sequence: number; status: string } | null; haltedPayslips: Array<Record<string, unknown>>
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-seq1-run.json'), 'utf8')) as {
  before: { attendance: number }; runs: Array<{ id: string }>
}
if (run2.database !== 'tajwal_qa_maint05_202605' || run2.sequence2Run?.sequence !== 2 || run2.sequence2Run.status !== 'completed'
  || run2.haltedPayslips.length) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 attendance readback requires completed, non-halted sequence 2.')
}
const runId = run2.sequence2Run.id.replaceAll("'", "''")
const siteId = world.scope.site.id.replaceAll("'", "''")
const deptId = world.scope.department.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('recordId',ar.id,'attendanceRecordIds',json_build_array(ar.id),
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
      ) END) ORDER BY p.master_job_number,ar.entry_date,ec.id),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
    LEFT JOIN classification_run cr ON cr.id=dc.computed_by_run_id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${deptId}' AND ar.entry_date>=DATE '2026-05-01'
    AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution
`, { name: 'stage2-maint05-attendance-classification-readback-r2', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; records: Array<Record<string, any>> }
if (readback.database !== snapshotDb || readback.records.length !== seq1.before.attendance || readback.records.some(row => !row.classification)) {
  throw new HarnessError('DATABASE', `MAINT05 attendance readback expected ${seq1.before.attendance} fully classified records: ${JSON.stringify({ db: readback.database, count: readback.records.length, unclassified: readback.records.filter(row => !row.classification).length })}.`)
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const records = readback.records.map(row => {
  const person = personById.get(row.personId)
  const contract = contractById.get(row.contractId)
  if (!person || !contract) throw new HarnessError('DATABASE', `Attendance row does not map to the accepted GOLD05 world: ${JSON.stringify(row)}.`)
  return { ...row, alias: person.alias, contractCode: contract.patternAssignments[0]?.patternCode.match(/^MNT05-CYCLE-(R-[0-9]+)-/)?.[1] ?? null,
    attendanceType: contract.attendanceType, payRateKind: contract.payRateKind, rateJod: contract.payRate,
    jobTitle: contract.jobTitle, isPrimary: contract.isPrimary,
    classification: { ...row.classification, basic_seconds: row.classification.basicSeconds,
      overtime_seconds: row.classification.overtimeSeconds, rest_day_seconds: row.classification.restDaySeconds,
      holiday_seconds: row.classification.holidaySeconds, regular_seconds: row.classification.basicSeconds,
      ot_seconds: row.classification.overtimeSeconds } }
})
const perContract = world.contracts.map(contract => {
  const rows = records.filter(row => row.contractId === contract.id)
  const sum = (field: string) => rows.reduce((total, row) => total + Number(row.classification[field] ?? 0), 0)
  const code = contract.patternAssignments[0]?.patternCode.match(/^MNT05-CYCLE-(R-[0-9]+)-/)?.[1] ?? null
  return { alias: contract.alias, contractCode: code, contractId: contract.id, attendanceType: contract.attendanceType,
    payRateKind: contract.payRateKind, payRate: contract.payRate, jobTitle: contract.jobTitle, isPrimary: contract.isPrimary,
    attendanceRows: rows.length, records: rows, actualSeconds: sum('actualSeconds'), basicSeconds: sum('basicSeconds'),
    overtimeSeconds: sum('overtimeSeconds'), restDaySeconds: sum('restDaySeconds'), holidaySeconds: sum('holidaySeconds'),
    phAllowanceSeconds: sum('phAllowanceSeconds'), authorizedOvertimeSeconds: sum('authorizedOvertimeSeconds'),
    unauthorizedOvertimeSeconds: sum('unauthorizedOvertimeSeconds') }
})
const totals = perContract.reduce((out, row) => ({ attendanceRows: out.attendanceRows + row.attendanceRows,
  actualSeconds: out.actualSeconds + row.actualSeconds, basicSeconds: out.basicSeconds + row.basicSeconds,
  overtimeSeconds: out.overtimeSeconds + row.overtimeSeconds, restDaySeconds: out.restDaySeconds + row.restDaySeconds,
  holidaySeconds: out.holidaySeconds + row.holidaySeconds, phAllowanceSeconds: out.phAllowanceSeconds + row.phAllowanceSeconds,
  authorizedOvertimeSeconds: out.authorizedOvertimeSeconds + row.authorizedOvertimeSeconds,
  unauthorizedOvertimeSeconds: out.unauthorizedOvertimeSeconds + row.unauthorizedOvertimeSeconds }),
  { attendanceRows: 0, actualSeconds: 0, basicSeconds: 0, overtimeSeconds: 0, restDaySeconds: 0, holidaySeconds: 0,
    phAllowanceSeconds: 0, authorizedOvertimeSeconds: 0, unauthorizedOvertimeSeconds: 0 })
const classificationRuns = [...new Map(records.map(row => [row.classification.computedByRunId, row.classification.classificationRun])).values()]
const classificationRunCounts = classificationRuns.reduce((counts, run) => {
  const key = `${run?.triggerKind ?? 'missing'}:${run?.status ?? 'missing'}`
  counts[key] = (counts[key] ?? 0) + 1
  return counts
}, {} as Record<string, number>)
const classSourceCounts = { records: records.length,
  withClassificationRun: records.filter(row => row.classification.classificationRun?.status === 'complete').length,
  haltedClassificationRuns: classificationRuns.filter(run => Number(run?.haltedCount ?? 0) > 0 || run?.status !== 'complete').length,
  uniqueClassificationRuns: classificationRuns.length, byTriggerAndStatus: classificationRunCounts }
const system = { database: snapshotDb, period: '2026-05', runId: run2.sequence2Run.id,
  totals: { ...totals, actualHours: totals.actualSeconds / 3600, basicHours: totals.basicSeconds / 3600,
    overtimeHours: totals.overtimeSeconds / 3600, restDayHours: totals.restDaySeconds / 3600,
    holidayHours: totals.holidaySeconds / 3600, phAllowanceHours: totals.phAllowanceSeconds / 3600,
    authorizedOvertimeHours: totals.authorizedOvertimeSeconds / 3600,
    unauthorizedOvertimeHours: totals.unauthorizedOvertimeSeconds / 3600 },
  classSourceCounts, classificationPersistence: 'day_classification.computed_by_run_id references classification_run provenance, not payroll_run IDs; the final readback includes each completed classifier run and its trigger.',
  records, perContract,
  overlay: { publicHolidayAcceptanceHours: 1215.5, restDayAcceptanceHours: 242,
    overtimeAuthorizationHours: 1444,
    note: 'MAINT05 run inputs accepted 133 PH work dates, 24 rest-day work dates, and 494 OT authorizations.' },
  sqlEvidence: raw.path }
if (classSourceCounts.withClassificationRun !== records.length || classSourceCounts.haltedClassificationRuns !== 0) {
  throw new HarnessError('DATABASE', `GOLD05 attendance classification provenance is missing or halted: ${JSON.stringify(classSourceCounts)}.`)
}
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/attendance.json'), `${JSON.stringify(system, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: system.database, runSequence: 2, attendanceRows: totals.attendanceRows,
  actualHours: totals.actualSeconds / 3600, basicHours: totals.basicSeconds / 3600, overtimeHours: totals.overtimeSeconds / 3600,
  restDayHours: totals.restDaySeconds / 3600, holidayHours: totals.holidaySeconds / 3600,
  authorizedOvertimeHours: totals.authorizedOvertimeSeconds / 3600, unauthorizedOvertimeHours: totals.unauthorizedOvertimeSeconds / 3600,
  contracts: perContract.length, classSourceCounts, sqlEvidence: raw.path })}\n`)
