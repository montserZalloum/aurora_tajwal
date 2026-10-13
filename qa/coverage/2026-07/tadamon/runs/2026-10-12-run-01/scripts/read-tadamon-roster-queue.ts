import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon roster queue read requires the guarded working DB and 3570/4743 stack.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let siteQueue: Awaited<ReturnType<typeof t7.listQueueByKind>>
let globalQueue: Awaited<ReturnType<typeof t7.listQueueByKind>>
try {
  const page = await loginAs(context, 'U-140', config)
  siteQueue = await t7.listQueueByKind(page, {
    kind: 'roster_mismatch',
    siteName: 'تضامن',
  }, { config, evidence: 'shot', evidenceKey: 'stage1-t7-roster-mismatch-site-filter' })
  globalQueue = await t7.listQueueByKind(page, { kind: 'roster_mismatch' }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const periods = new Map<string, number>()
for (const row of siteQueue.rows) {
  const period = String(row.subject_ref && typeof row.subject_ref === 'object' ? (row.subject_ref as Record<string, unknown>).period ?? 'unknown' : 'unknown')
  periods.set(period, (periods.get(period) ?? 0) + 1)
}
const report = {
  actor: 'U-140/project_manager',
  database: config.expectedDb,
  selectedKind: 'roster_mismatch',
  site: siteQueue.site,
  siteRowCount: siteQueue.rows.length,
  globalRowCount: globalQueue.rows.length,
  siteMatchesGlobal: siteQueue.rows.length === globalQueue.rows.length && siteQueue.rows.every((row) => row.site_id === siteQueue.site),
  byPeriod: [...periods.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, count]) => ({ period, count })),
  rows: siteQueue.rows,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t7-roster-mismatch-site-filter.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, site: report.site, siteRowCount: report.siteRowCount, globalRowCount: report.globalRowCount, siteMatchesGlobal: report.siteMatchesGlobal, byPeriod: report.byPeriod })}\n`)
