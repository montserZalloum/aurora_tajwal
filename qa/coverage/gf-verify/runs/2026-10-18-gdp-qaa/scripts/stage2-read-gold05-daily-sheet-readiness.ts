import { readFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveData, saveShot } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 daily-sheet readiness requires the guarded qaa DB and ports 3761/4961.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { nameAr: string }; department: { nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const aliasByNumber = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const prep = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-daily-sheet-preparation.json'), 'utf8')) as {
  database: string; outcomes: Array<{ date: string; result: string; message?: string }>; readback: { database: string; count: number }
}
if (prep.database !== config.expectedDb || prep.readback.database !== config.expectedDb
  || prep.readback.count !== 31 || prep.outcomes.length !== 31) {
  throw new HarnessError('CONFIGURATION', `Readiness requires the 31-day preparation checkpoint: ${JSON.stringify(prep.readback)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-SUPERVISOR' })
const checks: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-GOLD05-SUPERVISOR', config)
  for (const [index, outcome] of prep.outcomes.entries()) {
    try {
      const readiness = await t2.readDailySheetReadiness(page, {
        date: outcome.date, site: world.scope.site.nameAr, department: world.scope.department.nameAr,
      }, { config }) as Record<string, any>
      const ready = readiness.ready === true && readiness.blockers.length === 0
        && readiness.signControlPresent === true && readiness.signDisabled === false
      if (outcome.date === '2026-05-30') await saveShot(page, 'D01', 'stage2-t2-gold05-readiness-may-30')
      checks.push({ date: outcome.date, preparation: outcome.result, preparationMessage: outcome.message ?? null,
        readiness: { ready: readiness.ready, signControlPresent: readiness.signControlPresent, signDisabled: readiness.signDisabled,
          blockers: readiness.blockers.map((row: any) => ({ alias: aliasByNumber.get(row.employee.employee_number) ?? 'UNKNOWN',
            kind: row.kind, date: row.day, hasResolutionRoute: Boolean(row.resolution?.href) })) },
        result: ready && outcome.result === 'PASS' ? 'PASS' : 'BLOCKED' })
    } catch (error) {
      checks.push({ date: outcome.date, preparation: outcome.result, preparationMessage: outcome.message ?? null,
        result: 'READ_FAILURE', errorKind: typeof error === 'object' && error !== null && 'kind' in error
          ? String((error as { kind: unknown }).kind) : null, message: error instanceof Error ? error.message : String(error) })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const report = { database: config.expectedDb, actor: 'QA-GOLD05-SUPERVISOR / scoped site supervisor',
  source: 'One authoritative T-2 readiness read per May date after the 31-sheet preparation readback.',
  sheetCount: checks.length, readyCount: checks.filter(row => row.result === 'PASS').length,
  blockedCount: checks.filter(row => row.result === 'BLOCKED').length,
  readFailures: checks.filter(row => row.result === 'READ_FAILURE').length,
  allReady: checks.length === 31 && checks.every(row => row.result === 'PASS'), outcomes: checks }
saveData('stage2-gold05-daily-sheet-readiness-final', report)
process.stdout.write(`${JSON.stringify({ database: report.database, sheetCount: report.sheetCount, readyCount: report.readyCount,
  blockedCount: report.blockedCount, readFailures: report.readFailures, allReady: report.allReady })}\n`)
