import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC queue read requires the guarded working DB and 3580/4753 stack.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let whiteSite: Awaited<ReturnType<typeof t7.readQueueOverview>>
let shadeehSite: Awaited<ReturnType<typeof t7.readQueueOverview>>
let global: Awaited<ReturnType<typeof t7.readQueueOverview>>
const queueKinds = ['unauthorised_overtime', 'roster_mismatch', 'over_16h_person_day', 'over_20h_span', 'unknown_badge']
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'U-140', config)
  whiteSite = await t7.readQueueOverview(page, { siteName: 'الأبيض' }, {
    config, evidence: 'shot', evidenceKey: 'stage1-t7-queue-overview-albayda',
  })
  shadeehSite = await t7.readQueueOverview(page, { siteName: 'الشيدية' }, { config })
  global = await t7.readQueueOverview(page, {}, { config })
  for (const kind of queueKinds) lists[kind] = await t7.listQueueByKind(page, { kind }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}
const byKindAndStatus = new Map<string, number>()
for (const rows of Object.values(lists)) for (const row of rows.rows) {
  const key = `${row.kind}|${row.status ?? 'unknown'}`
  byKindAndStatus.set(key, (byKindAndStatus.get(key) ?? 0) + 1)
}
const report = {
  actor: 'U-140/project_manager',
  database: config.expectedDb,
  sites: [whiteSite, shadeehSite].map((site) => ({
    site: site.site,
    totals: site.totals,
    totalRowCount: site.total_row_count,
    apiKinds: site.kinds,
    uiKinds: site.uiKinds,
    rows: site.rows,
  })),
  global: {
    totals: global.totals,
    totalRowCount: global.total_row_count,
    apiKinds: global.kinds,
    uiKinds: global.uiKinds,
    rows: global.rows,
  },
  listsByKind: Object.fromEntries(Object.entries(lists).map(([kind, value]) => [kind, {
    site: value.site,
    totalRowCount: value.rows.length,
    rows: value.rows,
  }])),
  byKindAndStatus: [...byKindAndStatus.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, count]) => {
    const [kind, status] = key.split('|')
    return { kind, status, count }
  }),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t7-queue-overview.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sites: report.sites.map(({ site, totals, totalRowCount }) => ({ site, totals, totalRowCount })), global: { totals: report.global.totals, totalRowCount: report.global.totalRowCount }, byKindAndStatus: report.byKindAndStatus })}\n`)
