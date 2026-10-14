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
  throw new HarnessError('CONFIGURATION', 'GAS05 May 29 readiness inspection requires the guarded DB and ports 3620/4793.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GAS05-SUPERVISOR' })
let readiness: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-GAS05-SUPERVISOR', config)
  readiness = await t2.readDailySheetReadiness(page, { date: '2026-05-29', site: world.scope.site.name,
    department: world.scope.department.name }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-gas05-may29-midnight-readiness' }) as Record<string, unknown>
} finally { await closeContext(context); await browser.close() }
const output = { database: config.expectedDb, actor: 'QA-GAS05-SUPERVISOR / scoped site supervisor', readiness }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gas05-may29-readiness.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
