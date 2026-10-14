import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 May 30 readiness verification requires the guarded DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { nameAr: string }; department: { nameAr: string } }
}
const prior = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-daily-sheet-readiness-final.json'), 'utf8')) as {
  database: string; outcomes: Array<Record<string, any>>; sheetCount: number
}
const decisions = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-midnight-decisions.json'), 'utf8')) as {
  database: string; valid: boolean; expectedCount: number; readback: Array<Record<string, any>>
}
const may30 = prior.outcomes.find(row => row.date === '2026-05-30')
if (prior.database !== config.expectedDb || prior.sheetCount !== 31 || prior.outcomes.length !== 31
  || prior.outcomes.filter(row => row.result !== 'PASS').length !== 1 || may30?.result !== 'BLOCKED'
  || decisions.database !== config.expectedDb || decisions.valid !== true || decisions.expectedCount !== 3
  || decisions.readback.length !== 3 || decisions.readback.some(row => row.date !== '2026-05-30' || row.status !== 'resolved')) {
  throw new HarnessError('CONFIGURATION', `May 30 final readiness needs only the reviewed BR-5a block outstanding: ${JSON.stringify({
    priorIssues: prior.outcomes.filter(row => row.result !== 'PASS'), decisions,
  })}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-SUPERVISOR' })
let readiness: Record<string, any>
try {
  const page = await loginAs(context, 'QA-GOLD05-SUPERVISOR', config)
  readiness = await t2.readDailySheetReadiness(page, { date: '2026-05-30', site: world.scope.site.nameAr,
    department: world.scope.department.nameAr }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-gold05-may30-readiness-cleared' }) as Record<string, any>
} finally {
  await closeContext(context)
  await browser.close()
}
if (readiness.ready !== true || readiness.blockers.length !== 0 || readiness.signControlPresent !== true || readiness.signDisabled !== false) {
  throw new HarnessError('DATABASE', `May 30 T-2 readiness is not clear after the BR-5a choices: ${JSON.stringify(readiness)}.`)
}
const outcomes = prior.outcomes.map(row => row.date === '2026-05-30'
  ? { date: row.date, result: 'PASS', resolvedAfter: 'stage2-gold05-midnight-decisions.json', priorBlockers: row.readiness?.blockers,
    finalReadiness: readiness }
  : row)
const report = { ...prior, outcomes, readyCount: 31, blockedCount: 0, readFailures: 0, allReady: outcomes.length === 31 && outcomes.every(row => row.result === 'PASS'),
  resolution: { decisionReadback: 'stage2-gold05-midnight-decisions.json', resolvedCount: decisions.readback.length },
  finalVerification: 'One live T-2 readiness read for May 30 after resolving the three explicitly linked BR-5a choices; earlier 30 daily readiness reads retained.' }
if (!report.allReady) throw new HarnessError('DATABASE', `Final sheet readiness is incomplete: ${JSON.stringify(outcomes.filter(row => row.result !== 'PASS'))}.`)
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-daily-sheet-readiness-final.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sheetCount: report.sheetCount, readyCount: report.readyCount,
  blockedCount: report.blockedCount, may30: readiness, allReady: report.allReady })}\n`)
