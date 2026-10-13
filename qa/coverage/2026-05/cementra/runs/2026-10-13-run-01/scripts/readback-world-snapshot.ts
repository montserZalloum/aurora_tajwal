import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const mainDb = 'tajwal_qa_cem05_202605'
const snapshotDb = `${mainDb}_snap_world`
const config = loadConfig()
assertGuardedDatabase(config)
if (![mainDb, snapshotDb].includes(config.expectedDb ?? '')) throw new Error('CEM05 snapshot world readback requires the guarded main DB or exact _snap_world clone.')
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as any
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string; personId: string }>
if (world.database !== mainDb || registered.length !== 60) throw new Error('CEM05 snapshot verification needs the saved main-world readback and exactly 60 registered people.')
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`
const personIds = registered.map((row) => sqlText(row.personId)).join(',')
const badges = (world.badgeMappings.mappings as any[]).map((row) => sqlText(row.rawBadge)).join(',')
const batchLabel = world.advances.batch.label
const serial = world.device.device.serial
const siteId = world.device.device.siteId
const departmentId = world.siteDepartment.departmentId
const readback = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'migrationHead',(SELECT max(version) FROM schema_migration),
    'counts',json_build_object(
      'people',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.archived_at IS NULL),
      'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${departmentId}' AND ec.status='active' AND ec.effective_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
      'primaryContracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${departmentId}' AND ec.status='active' AND ec.is_primary AND ec.effective_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
      'patternAssignments',(SELECT count(*) FROM pattern_assignment pa JOIN employment_contract ec ON ec.id=pa.employment_contract_id WHERE ec.person_id IN (${personIds}) AND pa.valid_from=ec.effective_from AND ec.status='active' AND pa.valid_from BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
      'contractAllowances',(SELECT count(*) FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id WHERE ec.person_id IN (${personIds}) AND ec.site_id='${siteId}' AND ec.department_id='${departmentId}'),
      'ssEnrolled',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.ss_enrolled IS TRUE),
      'ssNotEnrolled',(SELECT count(*) FROM person p WHERE p.id IN (${personIds}) AND p.ss_enrolled IS FALSE),
      'postedAdvancePlans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batchLabel}' AND p.kind='advance_plan' AND p.status='posted'),
      'postedHireDatePlans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.label_ar='${batchLabel}' AND p.kind='hire_date' AND p.status='posted'),
      'devices',(SELECT count(*) FROM device WHERE serial='${serial}' AND retired_at IS NULL),
      'siteBadges',(SELECT count(*) FROM person_identifier pi WHERE pi.kind='client_badge' AND pi.scope_site_id='${siteId}' AND pi.value IN (${badges})),
      'mayPeriods',(SELECT count(*) FROM accounting_period WHERE year_month='2026-05'),
      'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
      'mayPayslips',(SELECT count(*) FROM payslip WHERE period_ref='2026-05'),
      'maySettlementComponents',(SELECT count(*) FROM payslip_line pl JOIN payslip p ON p.id=pl.payslip_id WHERE p.period_ref='2026-05' AND pl.line_type='settlement_component'),
      'punchEvents',(SELECT count(*) FROM punch_event)
    )
  )::text
`, { name: `cem05-final-world-snapshot-readback-${config.expectedDb}`, config }).result.trim()) as { database: string; migrationHead: number; counts: Record<string, number> }
const expectedCounts = world.finalDatabaseReadback.counts as Record<string, number>
const checkedKeys = ['people','contracts','primaryContracts','patternAssignments','contractAllowances','ssEnrolled','ssNotEnrolled','postedAdvancePlans','postedHireDatePlans','devices','siteBadges','mayPeriods','mayPayrollRuns','mayPayslips','maySettlementComponents']
const mismatches = checkedKeys.filter((key) => Number(readback.counts[key]) !== Number(expectedCounts[key]))
if (readback.database !== config.expectedDb || !readback.migrationHead || mismatches.length || Number(readback.counts.punchEvents) !== 0) {
  throw new Error(`CEM05 world snapshot readback mismatch (keys ${mismatches.join(',') || 'none'}; punchEvents=${readback.counts.punchEvents}): ${JSON.stringify(readback)}`)
}
const output = {
  database: readback.database,
  stage: config.expectedDb === snapshotDb ? 'world snapshot' : 'pre-snapshot source validation',
  sourceDatabase: mainDb,
  snapshot: config.expectedDb === snapshotDb ? snapshotDb : null,
  migrationHead: readback.migrationHead,
  counts: readback.counts,
  comparedToWorldJson: checkedKeys,
  punchEvents: readback.counts.punchEvents,
  importPerformed: false,
}
const outputPath = config.expectedDb === snapshotDb
  ? path.join(runDir, 'snapshots', `${snapshotDb}.readback.json`)
  : path.join(runDir, 'data', 'stage1-pre-snapshot-world-check.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEM05 WORLD ${config.expectedDb === snapshotDb ? 'SNAPSHOT' : 'SOURCE'} READBACK PASS ${JSON.stringify({ database: readback.database, counts: readback.counts, output: path.relative(runDir, outputPath) })}\n`)
