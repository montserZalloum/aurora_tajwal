import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-6 inspection requires the guarded main DB and ports 3600/4773.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const readbacks: Record<string, unknown> = {}
try {
  const page = await loginAs(context, 'U-140', config)
  readbacks.M04_16h_20260504 = await t6.readPunchesForPersonDay(page, { alias: 'M04', date: '2026-05-04' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t6-cem05-m04-16h-inspection',
  })
  readbacks.M01_24h_20260511 = await t6.readPunchesForPersonDay(page, { alias: 'M01', date: '2026-05-11' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t6-cem05-m01-24h-inspection',
  })
} finally {
  await closeContext(context)
  await browser.close()
}
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-6 punch inspector reader',
  pathTried: 'T-7 detail directs the reviewer to the T-6 punch inspector; readPunchesForPersonDay inspected the stored segments/pairs without repair.',
  resolution: 'No correction was saved; the fixture declares the 24-hour spans synthetic, and changing their segments would invent source data.',
  readbacks,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-t6-two-person-inspector-cem05.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, pathTried: report.pathTried, readbacks: Object.fromEntries(Object.entries(readbacks).map(([key, value]) => {
  const row = value as { rows?: unknown[]; pairs?: unknown[]; totals?: unknown }
  return [key, { rows: row.rows?.length ?? 0, pairs: row.pairs, totals: row.totals }]
})) })}\n`)
