import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 preread requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; hireDate: string }>
  cycle: { id: string; period_start: string; period_end: string; status: string; legal_entity_id: string; advance_batch_id: string | null }
  stage1aSetupReadback: { organization: { legalEntity: { id: string }; department: { id: string } }; payrollRules: { activeRuleSet: { id: string; version: number }; resolvedParams: { flatCycle: { enabled: boolean; standard_day_hours: number } } } }
}
if (world.cycle.period_start !== '2026-04-13' || world.cycle.period_end !== '2026-05-17' || world.cycle.status !== 'open'
  || world.cycle.advance_batch_id !== null || world.people.length !== 41) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 preread is not on the accepted open free-date cycle and 41-person world.')
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const legalEntityId = world.stage1aSetupReadback.organization.legalEntity.id.replaceAll("'", "''")
const departmentId = world.stage1aSetupReadback.organization.department.id.replaceAll("'", "''")
const personIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'currentDate',current_date::text,
    'cycle',(SELECT json_build_object('id',pc.id,'kind',pc.kind,'status',pc.status,'periodStart',pc.period_start::text,
      'periodEnd',pc.period_end::text,'legalEntityId',pc.legal_entity_id,'payModelRuleId',pc.pay_model_rule_id,
      'standardDayHours',pc.declared_standard_day_hours,'advanceBatchId',pc.advance_batch_id)
      FROM pay_cycle pc WHERE pc.id='${cycleId}'),
    'participants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id='${cycleId}' AND left_at IS NULL),
    'taxBrackets',COALESCE((SELECT json_agg(json_build_object('id',b.id,'validFrom',b.valid_from::text,'validTo',b.valid_to::text,
      'sequence',b.sequence,'lower',b.lower::text,'upper',b.upper::text,'rate',b.rate::text,
      'annualExemption',b.annual_exemption::text,'source',b.source,'confirmed',b.confirmed)
      ORDER BY b.sequence) FROM income_tax_bracket b WHERE b.legal_entity_id='${legalEntityId}'
      AND b.valid_from<=DATE '2026-05-17' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-04-13')),'[]'::json),
    'ssWageBounds',COALESCE((SELECT json_agg(json_build_object('validFrom',b.valid_from::text,'validTo',b.valid_to::text,
      'ceiling',b.ceiling::text,'floor',b.floor::text,'employeeRate',b.employee_rate::text,'employerRate',b.employer_rate::text,
      'source',b.source,'confirmed',b.confirmed) ORDER BY b.valid_from) FROM ss_wage_bound b
      WHERE b.legal_entity_id='${legalEntityId}' AND b.valid_from<=DATE '2026-05-17'
        AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-04-13')),'[]'::json),
    'people',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,
      'hireDate',p.hire_date::text,'status',p.status,'ssEnrolled',p.ss_enrolled,'ssEnrolledFrom',p.ss_enrolled_from::text)
      ORDER BY p.master_job_number) FROM person p WHERE p.id IN (${personIds}) AND p.archived_at IS NULL),'[]'::json),
    'sheets',(SELECT count(*)::int FROM daily_sheet ds WHERE ds.department_id='${departmentId}'
      AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),
    'completedSheetInstances',(SELECT count(*)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      WHERE ds.department_id='${departmentId}' AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17' AND ai.state='completed'),
    'openSheetDates',COALESCE((SELECT json_agg(ds.sheet_date::text ORDER BY ds.sheet_date) FROM daily_sheet ds
      WHERE ds.department_id='${departmentId}'
        AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17' AND ds.status='open'),'[]'::json),
    'payrollRuns',(SELECT count(*)::int FROM payroll_run WHERE pay_cycle_id='${cycleId}'),
    'payslips',(SELECT count(*)::int FROM payslip ps JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE pr.pay_cycle_id='${cycleId}')
  )::text
`, { name: 'stage2-shut0405-p2-preread-tax-ss-hires', config })
type PersonRow = { personId: string; jobNumber: string; hireDate: string; status: string; ssEnrolled: boolean; ssEnrolledFrom: string | null }
type Preread = { database: string; currentDate: string; cycle: Record<string, unknown>; participants: number
  taxBrackets: Array<Record<string, unknown>>; ssWageBounds: Array<Record<string, unknown>>; people: PersonRow[]
  sheets: number; completedSheetInstances: number; openSheetDates: string[]; payrollRuns: number; payslips: number }
const readback = JSON.parse(raw.result.trim()) as Preread
const aliasById = new Map(world.people.map(person => [person.personId, person.alias]))
const hireDates = readback.people.map(person => ({ alias: aliasById.get(person.personId) ?? 'unmapped', hireDate: person.hireDate,
  status: person.status, ssEnrolled: person.ssEnrolled, ssEnrolledFrom: person.ssEnrolledFrom }))
const hireMismatches = world.people.filter(person => readback.people.find(row => row.personId === person.personId)?.hireDate !== person.hireDate)
  .map(person => ({ alias: person.alias, expectedSetupHireDate: person.hireDate,
    databaseHireDate: readback.people.find(row => row.personId === person.personId)?.hireDate ?? null }))
const readinessValid = readback.database === config.expectedDb && readback.participants === 41 && readback.people.length === 41
  && readback.taxBrackets.length > 0 && readback.ssWageBounds.length > 0 && hireMismatches.length === 0
  && readback.people.every(person => person.ssEnrolled === false && person.ssEnrolledFrom === null)
  && readback.sheets === 35 && readback.completedSheetInstances === 23 && readback.openSheetDates.length === 12
  && readback.payrollRuns === 0 && readback.payslips === 0
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant',
  source: 'One read-only prerequisite snapshot immediately before the single P-2 cycle attempt.', readinessValid,
  payRule: { ruleSetId: world.stage1aSetupReadback.payrollRules.activeRuleSet.id,
    ruleSetVersion: world.stage1aSetupReadback.payrollRules.activeRuleSet.version,
    flatCycleEnabled: world.stage1aSetupReadback.payrollRules.resolvedParams.flatCycle.enabled,
    standardDayHours: world.stage1aSetupReadback.payrollRules.resolvedParams.flatCycle.standard_day_hours },
  taxBrackets: readback.taxBrackets, ssWageBounds: readback.ssWageBounds, hireDates, hireMismatches,
  socialSecurity: { enrolledCount: readback.people.filter(person => person.ssEnrolled).length,
    noneEnrolled: readback.people.every(person => !person.ssEnrolled) },
  cycle: readback.cycle, participants: readback.participants,
  sheetReadiness: { sheets: readback.sheets, completedApprovalInstances: readback.completedSheetInstances,
    openSheetDates: readback.openSheetDates }, preRun: { payrollRuns: readback.payrollRuns, payslips: readback.payslips },
  sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-p2-preread.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, readinessValid, taxBrackets: report.taxBrackets.length,
  ssWageBounds: report.ssWageBounds.length, hires: hireDates.length, hireMismatches: hireMismatches.length,
  ssEnrolled: report.socialSecurity.enrolledCount, participants: report.participants, sheets: report.sheetReadiness,
  preRun: report.preRun, sqlEvidence: report.sqlEvidence })}\n`)
if (!readinessValid) throw new HarnessError('DATABASE', `P-2 readiness preread failed: ${JSON.stringify({ db: readback.database,
  participants: readback.participants, people: readback.people.length, taxBrackets: readback.taxBrackets.length,
  ssWageBounds: readback.ssWageBounds.length, hireMismatches, ssEnrolled: readback.people.filter(person => person.ssEnrolled).length,
  sheets: readback.sheets, completed: readback.completedSheetInstances, openDates: readback.openSheetDates.length,
  runs: readback.payrollRuns, payslips: readback.payslips })}.`)
