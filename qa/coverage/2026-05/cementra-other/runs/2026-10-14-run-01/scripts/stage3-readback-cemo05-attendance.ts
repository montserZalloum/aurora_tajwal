import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const snapshotDb = 'tajwal_qa_cemo05_202605_snap_computed_r2'
if (config.expectedDb !== snapshotDb || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', `CEMO05 attendance readback requires ${snapshotDb} with guarded 3610/4783 configuration.`)
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string }; department: { id: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; contractKey: string; contractRole: string; salaryRow: number; payRate: string; jobTitle: string; isPrimary: boolean }>
}
const run = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-cemo05-p2-run.json'), 'utf8')) as {
  database: string; before: { attendance: number }; runs: Array<{ id: string }>; haltedPayslips: Array<Record<string, unknown>>
}
if (run.database !== 'tajwal_qa_cemo05_202605' || run.runs.length !== 1 || run.haltedPayslips.length) {
  throw new HarnessError('CONFIGURATION', 'Attendance readback is not run after a halted/absent P-2 attempt.')
}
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
        'computedByRunId',dc.computed_by_run_id,'qualifiesAsWorkedDay',dc.qualifies_as_worked_day
      ) END) ORDER BY p.master_job_number,ar.entry_date,ec.id),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${deptId}' AND ar.entry_date>=DATE '2026-05-01'
    AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution
`, { name: 'stage3-cemo05-attendance-classification-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; records: Array<Record<string, any>> }
if (readback.database !== snapshotDb || readback.records.length !== run.before.attendance || readback.records.some(row => !row.classification)) {
  throw new HarnessError('DATABASE', `Attendance readback expected ${run.before.attendance} fully classified records: ${JSON.stringify({ db: readback.database, count: readback.records.length, unclassified: readback.records.filter(row => !row.classification).length })}.`)
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const records = readback.records.map(row => {
  const person = personById.get(row.personId)
  const contract = contractById.get(row.contractId)
  if (!person || !contract) throw new HarnessError('DATABASE', `Attendance row does not map to the accepted CEMO05 world: ${JSON.stringify(row)}.`)
  return { ...row, alias: person.alias, contractRole: contract.contractRole, contractKey: contract.contractKey,
    salaryRow: contract.salaryRow, isPrimary: contract.isPrimary, jobTitle: contract.jobTitle, rateJodPerHour: contract.payRate }
})
const perContract = world.contracts.map(contract => {
  const rows = records.filter(row => row.contractKey === contract.contractKey)
  const sum = (field: string) => rows.reduce((total, row) => total + Number(row.classification[field] ?? 0), 0)
  return { alias: contract.alias, contractRole: contract.contractRole, contractKey: contract.contractKey, contractId: contract.id,
    salaryRow: contract.salaryRow, isPrimary: contract.isPrimary, jobTitle: contract.jobTitle, rateJodPerHour: contract.payRate,
    attendanceRows: rows.length, records: rows, recordedDeviceSeconds: rows.reduce((total, row) => total + Number(row.deviceSeconds ?? 0), 0),
    payableSeconds: rows.reduce((total, row) => total + Number(row.payableSeconds ?? 0), 0), actualSeconds: sum('actualSeconds'),
    basicSeconds: sum('basicSeconds'), overtimeSeconds: sum('overtimeSeconds'), restDaySeconds: sum('restDaySeconds'), holidaySeconds: sum('holidaySeconds') }
})
const totals = perContract.reduce((out, row) => ({ attendanceRows: out.attendanceRows + row.attendanceRows,
  actualSeconds: out.actualSeconds + row.actualSeconds, basicSeconds: out.basicSeconds + row.basicSeconds,
  overtimeSeconds: out.overtimeSeconds + row.overtimeSeconds, restDaySeconds: out.restDaySeconds + row.restDaySeconds,
  holidaySeconds: out.holidaySeconds + row.holidaySeconds }), { attendanceRows: 0, actualSeconds: 0, basicSeconds: 0, overtimeSeconds: 0, restDaySeconds: 0, holidaySeconds: 0 })
const system = { database: snapshotDb, period: '2026-05', totals: { ...totals, actualHours: totals.actualSeconds / 3600,
  basicHours: totals.basicSeconds / 3600, overtimeHours: totals.overtimeSeconds / 3600,
  restDayHours: totals.restDaySeconds / 3600, holidayHours: totals.holidaySeconds / 3600 }, perContract, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/attendance-r2.json'), `${JSON.stringify(system, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: system.database, attendanceRows: totals.attendanceRows, actualHours: totals.actualSeconds / 3600,
  basicHours: totals.basicSeconds / 3600, overtimeHours: totals.overtimeSeconds / 3600, restDayHours: totals.restDaySeconds / 3600,
  holidayHours: totals.holidaySeconds / 3600, contracts: perContract.length, sqlEvidence: raw.path })}\n`)
