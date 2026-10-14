import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 final T-2 readiness requires the guarded DB and ports 3620/4793.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
}
const prep = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gas05-daily-sheet-preparation.json'), 'utf8')) as {
  outcomes: Array<{ date: string; result: string; message?: string }>; readback: { database: string; count: number }
}
if (prep.readback.database !== config.expectedDb || prep.readback.count !== 31 || prep.outcomes.length !== 31) {
  throw new HarnessError('CONFIGURATION', `Final sheet readiness requires the first 31-sheet readback: ${JSON.stringify(prep.readback)}.`)
}
const prior = prep.outcomes.find(row => row.date === '2026-05-29')
if (prior?.result !== 'BLOCKED' || !prior.message?.includes('midnight_ph_choice')) {
  throw new HarnessError('CONFIGURATION', 'Expected the preserved May 29 readiness result to name the three midnight choices.')
}
const midnight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gas05-midnight-decisions.json'), 'utf8')) as {
  valid: boolean; expectedCount: number; readback: Array<{ date: string; chosenSource: string; reasonCode: string }>
}
if (!midnight.valid || midnight.expectedCount !== 3 || midnight.readback.length !== 3
  || midnight.readback.some(row => row.date !== '2026-05-29' || row.chosenSource !== 'overtime_first' || row.reasonCode !== 'تصحيح إداري')) {
  throw new HarnessError('CONFIGURATION', 'BR-5a decision readback is not complete for the blocked T-2 day.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
let readiness: Record<string, any>
try {
  const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
  readiness = await t2.readDailySheetReadiness(page, { date: '2026-05-29', site: world.scope.site.name,
    department: world.scope.department.name }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-gas05-may29-readiness-cleared' }) as Record<string, any>
} finally { await closeContext(context); await browser.close() }
if (readiness.ready !== true || readiness.blockers.length !== 0 || readiness.signControlPresent !== true || readiness.signDisabled !== false) {
  throw new HarnessError('DATABASE', `May 29 T-2 readiness is not clear after the three BR-5a decisions: ${JSON.stringify(readiness)}.`)
}
const outcomes = prep.outcomes.map(row => row.date === '2026-05-29'
  ? { date: row.date, result: 'PASS', resolvedAfter: 'stage2-gas05-midnight-decisions.json', priorBlocker: row.message,
      finalReadiness: { ready: true, blockers: 0, signDisabled: false } }
  : row)
if (outcomes.length !== 31 || outcomes.some(row => row.result !== 'PASS')) {
  throw new HarnessError('DATABASE', `May T-2 readiness is not complete across all 31 sheets: ${JSON.stringify(outcomes.filter(row => row.result !== 'PASS'))}.`)
}
const report = { database: config.expectedDb, actor: 'QA-GAS05-SUPERVISOR / scoped site supervisor',
  source: 'One live May 29 T-2 readiness read after resolving the three BR-5a queue items; initial 30/31 preparation plus 31-sheet SQL readback preserved.',
  sheetCount: 31, allReady: true, may29Readiness: readiness, outcomes,
  initialPreparation: 'data/stage2-gas05-daily-sheet-preparation.json',
  sqlEvidence: readFileSync(path.join(runDir, 'data/stage2-gas05-daily-sheet-preparation.json'), 'utf8').length ? 'stage2-gas05-t2-sheet-preparation-readback' : null }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gas05-daily-sheet-readiness-final.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sheetCount: report.sheetCount, allReady: report.allReady,
  may29Blockers: readiness.blockers.length, signDisabled: readiness.signDisabled })}\n`)
