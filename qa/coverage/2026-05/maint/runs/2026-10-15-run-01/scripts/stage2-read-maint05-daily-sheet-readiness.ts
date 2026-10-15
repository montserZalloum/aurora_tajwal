import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 daily-sheet readiness requires the guarded DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { nameAr: string }; department: { nameAr: string } }
}
const prep = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-daily-sheet-preparation.json'), 'utf8')) as {
  database: string; outcomes: Array<{ date: string; result: string; message?: string }>; readback: { database: string; count: number }
}
if (prep.database !== config.expectedDb || prep.readback.database !== config.expectedDb
  || prep.readback.count !== 31 || prep.outcomes.length !== 31) {
  throw new HarnessError('CONFIGURATION', `Readiness requires the 31-day preparation checkpoint: ${JSON.stringify(prep.readback)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-SUPERVISOR' })
const checks: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'QA-MAINT05-SUPERVISOR', config)
  for (const [index, outcome] of prep.outcomes.entries()) {
    try {
      const readiness = await t2.readDailySheetReadiness(page, {
        date: outcome.date, site: world.scope.site.nameAr, department: world.scope.department.nameAr,
      }, index === 0 || index === prep.outcomes.length - 1
        ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-t2-maint05-readiness-may-01' : 'stage2-t2-maint05-readiness-may-31' }
        : { config }) as Record<string, any>
      const ready = readiness.ready === true && readiness.blockers.length === 0
        && readiness.signControlPresent === true && readiness.signDisabled === false
      checks.push({ date: outcome.date, preparation: outcome.result, preparationMessage: outcome.message ?? null,
        readiness, result: ready && outcome.result === 'PASS' ? 'PASS' : 'BLOCKED' })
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

const report = { database: config.expectedDb, actor: 'QA-MAINT05-SUPERVISOR / scoped site supervisor',
  source: 'One authoritative T-2 readiness read per May date after the first 31-sheet preparation readback.',
  sheetCount: checks.length, readyCount: checks.filter(row => row.result === 'PASS').length,
  blockedCount: checks.filter(row => row.result === 'BLOCKED').length,
  readFailures: checks.filter(row => row.result === 'READ_FAILURE').length,
  allReady: checks.length === 31 && checks.every(row => row.result === 'PASS'), outcomes: checks }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-maint05-daily-sheet-readiness-final.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sheetCount: report.sheetCount, readyCount: report.readyCount,
  blockedCount: report.blockedCount, readFailures: report.readFailures, allReady: report.allReady })}\n`)
