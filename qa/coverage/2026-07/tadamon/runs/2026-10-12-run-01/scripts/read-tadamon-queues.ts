import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon queue read requires the guarded working DB and 3570/4743 stack.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let siteOverview: Awaited<ReturnType<typeof t7.readQueueOverview>>
let globalOverview: Awaited<ReturnType<typeof t7.readQueueOverview>>
try {
  const page = await loginAs(context, 'U-140', config)
  siteOverview = await t7.readQueueOverview(page, { siteName: 'تضامن' }, {
    config, evidence: 'shot', evidenceKey: 'stage1-t7-queue-overview-site-filter',
  })
  globalOverview = await t7.readQueueOverview(page, {}, { config })
} finally {
  await closeContext(context)
  await browser.close()
}
const byKindAndStatus = new Map<string, number>()
for (const row of globalOverview.rows) {
  const key = `${row.kind}|${row.status ?? 'unknown'}`
  byKindAndStatus.set(key, (byKindAndStatus.get(key) ?? 0) + 1)
}
const report = {
  actor: 'U-140/project_manager',
  database: config.expectedDb,
  siteFiltered: {
    site: siteOverview.site,
    totals: siteOverview.totals,
    totalRowCount: siteOverview.total_row_count,
    apiKinds: siteOverview.kinds,
    uiKinds: siteOverview.uiKinds,
    rows: siteOverview.rows,
  },
  global: {
    totals: globalOverview.totals,
    totalRowCount: globalOverview.total_row_count,
    apiKinds: globalOverview.kinds,
    uiKinds: globalOverview.uiKinds,
    rows: globalOverview.rows,
  },
  byKindAndStatus: [...byKindAndStatus.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => {
    const [kind, status] = key.split('|')
    return { kind, status, count }
  }),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t7-queue-overview.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, siteFiltered: report.siteFiltered, global: { totals: report.global.totals, totalRowCount: report.global.totalRowCount }, byKindAndStatus: report.byKindAndStatus })}\n`)
