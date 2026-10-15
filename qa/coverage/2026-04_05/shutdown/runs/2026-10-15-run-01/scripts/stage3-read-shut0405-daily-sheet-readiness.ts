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
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 sheet readiness requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; nameAr: string }>
  stage1aSetupReadback: { organization: { site: { id: string; name: string }; department: { id: string; name: string } } }
}
const history = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-historical-scope-readback.json'), 'utf8')) as {
  database: string; activePairs: number; activePairDates: Array<{ date: string; pairs: number }>
}
if (history.database !== config.expectedDb || history.activePairs !== 640 || history.activePairDates.length !== 35) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 readiness requires the verified 35-day attendance import.')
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
        day.date === '2026-04-27' || day.date === '2026-05-13'
          ? { config, evidence: 'shot', evidenceKey: day.date === '2026-04-27' ? 'stage3-t2-first-unsigned-sheet-readiness' : 'stage3-t2-last-unsigned-sheet-readiness' }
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

const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'sheets',(SELECT coalesce(json_agg(json_build_object('date',ds.sheet_date::text,'id',ds.id,'status',ds.status,
      'instanceState',ai.state,'stationCount',(SELECT count(*)::int FROM approval_action aa WHERE aa.instance_id=ai.id AND aa.subject_kind='daily_sheet'),
      'attendanceRecords',(SELECT count(*)::int FROM attendance_record ar WHERE ar.department_id=ds.department_id AND ar.entry_date=ds.sheet_date AND NOT ar.voided_by_reattribution))
      ORDER BY ds.sheet_date),'[]'::json) FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.site_id='${siteId}' AND ds.department_id='${departmentId}' AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),
    'openQueueItems',(SELECT count(*)::int FROM review_queue_item WHERE status='open'))::text
`, { name: 'stage3-shut0405-daily-sheet-readiness-readback', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; sheets: Array<{ date: string; id: string; status: string; instanceState: string | null; stationCount: number; attendanceRecords: number }>; openQueueItems: number }
const missingSheetDates = history.activePairDates.filter(day => !readback.sheets.some(sheet => sheet.date === day.date))
const unsignedDates = readback.sheets.filter(sheet => sheet.status !== 'supervisor_signed' && sheet.status !== 'client_signed').map(sheet => sheet.date)
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-SUPERVISOR / scoped site supervisor', scope: { site, department },
  importedActivePairs: history.activePairs, datesWithAttendance: history.activePairDates.length,
  readinessCounts: { ready: outcomes.filter(row => row.result === 'READY').length, blocked: outcomes.filter(row => row.result === 'BLOCKED').length,
    readFailures: outcomes.filter(row => row.result === 'READ_FAILURE').length }, outcomes, unsignedDates, readback,
  blockersByDate: outcomes.filter(row => row.result === 'BLOCKED').map(row => ({ date: row.date, signReason: (row.readiness as Record<string, unknown>).signReason,
    blockers: (row.readiness as Record<string, unknown>).blockers })), missingSheetDates, sqlEvidence: raw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-shut0405-daily-sheet-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, readiness: report.readinessCounts, unsignedDates, openQueueItems: readback.openQueueItems,
  materializedSheets: readback.sheets.length, missingSheetDates: missingSheetDates.length, blockersByDate: report.blockersByDate }) + '\n')
if (readback.database !== config.expectedDb || readback.sheets.length !== 35 || missingSheetDates.length || outcomes.length !== 35) {
  throw new HarnessError('DATABASE', 'SHUT0405 stage 3 daily sheet readback did not cover all 35 imported attendance dates.')
}
