import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 T-2 readiness requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; nameAr: string }>
  stage1aSetupReadback: { organization: { site: { id: string; name: string }; department: { id: string; name: string } } }
}
const imports = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-import-full.json'), 'utf8')) as {
  database: string; valid: boolean; batchReadback: { activePairs: number }
}
const history = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-historical-scope-readback.json'), 'utf8')) as {
  database: string; activePairs: number; activePairDates: Array<{ date: string; pairs: number }>
}
const ot = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-overtime-authorizations.json'), 'utf8')) as {
  database: string; valid: boolean; expectedCount: number; expectedHours: string; createdDuringExecution: number
}
if (imports.database !== config.expectedDb || !imports.valid || imports.batchReadback.activePairs !== 640
  || history.database !== config.expectedDb || history.activePairs !== 640 || history.activePairDates.length !== 35
  || ot.database !== config.expectedDb || ot.expectedCount !== 31 || ot.createdDuringExecution !== 0) {
  throw new HarnessError('CONFIGURATION', 'T-2 readiness requires the verified import, date list, and recorded OT-authorisation outcome.')
}
const siteId = world.stage1aSetupReadback.organization.site.id.replaceAll("'", "''")
const departmentId = world.stage1aSetupReadback.organization.department.id.replaceAll("'", "''")
const site = world.stage1aSetupReadback.organization.site.name
const department = world.stage1aSetupReadback.organization.department.name
const aliasByName = new Map(world.people.map(person => [person.nameAr, person.alias]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-SUPERVISOR' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-SHUT0405-SUPERVISOR', config)
  for (const [index, day] of history.activePairDates.entries()) {
    try {
      const readiness = await t2.readDailySheetReadiness(page, { site, department, date: day.date },
        index === 0 || index === history.activePairDates.length - 1
          ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-t2-shut0405-readiness-first-date' : 'stage2-t2-shut0405-readiness-last-date' }
          : { config })
      outcomes.push({ date: day.date, importedPairs: day.pairs, result: readiness.ready && readiness.signControlPresent && !readiness.signDisabled ? 'READY' : 'BLOCKED',
        readiness: { ready: readiness.ready, signControlPresent: readiness.signControlPresent, signDisabled: readiness.signDisabled,
          signReason: readiness.signReason, panelBlockerCount: readiness.panelBlockerCount,
          blockers: readiness.blockers.map(blocker => ({ alias: aliasByName.get(blocker.employee.display_name) ?? 'unmapped',
            date: blocker.day, kind: blocker.kind, description: blocker.description, resolution: blocker.resolution })) } })
    } catch (error) {
      outcomes.push({ date: day.date, importedPairs: day.pairs, result: 'READ_FAILURE', errorKind: typeof error === 'object' && error !== null && 'kind' in error
        ? String((error as { kind: unknown }).kind) : null, message: error instanceof Error ? error.message : String(error) })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const esc = (value: string) => value.replaceAll("'", "''")
const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'count',count(*)::int,
    'sheets',COALESCE(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,
      'instanceState',ai.state,'attendanceRecords',(SELECT count(*)::int FROM attendance_record ar
        WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution))
      ORDER BY ds.sheet_date),'[]'::json))::text
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.site_id='${esc(siteId)}' AND ds.department_id='${esc(departmentId)}'
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'
`, { name: 'stage2-shut0405-daily-sheet-readiness-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; count: number; sheets: Array<{ date: string; id: string; status: string; attendanceRecords: number }> }
const mismatches = history.activePairDates.filter(day => !readback.sheets.some(sheet => sheet.date === day.date))
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR / scoped site supervisor', scope: { site, department },
  importedActivePairs: history.activePairs, datesWithAttendance: history.activePairDates.length,
  expectedOTAuthorisation: { count: ot.expectedCount, hours: ot.expectedHours, created: ot.createdDuringExecution, result: 'BLOCKED: A-17 person picker has no current site members' },
  ready: outcomes.filter(row => row.result === 'READY').length, blocked: outcomes.filter(row => row.result === 'BLOCKED').length,
  readFailures: outcomes.filter(row => row.result === 'READ_FAILURE').length, outcomes, readback, missingSheetDates: mismatches, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-daily-sheet-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, datesWithAttendance: report.datesWithAttendance, ready: report.ready,
  blocked: report.blocked, readFailures: report.readFailures, materializedSheets: readback.count, missingSheetDates: mismatches.length,
  statuses: [...new Set(readback.sheets.map(row => row.status))], sqlEvidence: report.sqlEvidence })}\n`)
if (readback.database !== config.expectedDb || readback.count !== history.activePairDates.length || mismatches.length || outcomes.length !== history.activePairDates.length) {
  throw new HarnessError('DATABASE', `SHUT0405 expected 35 materialized daily sheets and readiness results: ${JSON.stringify({ count: readback.count, mismatches, outcomes: outcomes.length })}.`)
}
