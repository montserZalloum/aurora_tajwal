import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-7 queue read requires tajwal_qa_cem05_202605 and ports 3600/4773.')
}
const siteName = 'سمنترا — الراجحي'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'U-140', config)
  overview = await t7.readQueueOverview(page, { siteName }, {
    config, evidence: 'shot', evidenceKey: 'stage3-t7-cem05-full-queue-overview',
  })
  const visibleKinds = new Set(overview.uiKinds.map(({ kind }) => kind))
  const openKinds = overview.kinds.filter(kind => Number(kind.open_count ?? 0) > 0).map(kind => kind.kind)
  for (const kind of openKinds) {
    if (!visibleKinds.has(kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 API reports open ${kind}, but the UI kind rail entry is absent.`)
    lists[kind] = await t7.listQueueByKind(page, { kind, siteName }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const byKind = Object.fromEntries(Object.entries(lists).map(([kind, result]) => [kind, {
  count: result.rows.length,
  rows: result.rows,
}]))
const totalListItems = Object.values(lists).reduce((sum, result) => sum + result.rows.length, 0)
const openKindTotal = overview.kinds.reduce((sum, kind) => sum + Number(kind.open_count ?? 0), 0)
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-7 queue reader',
  siteName,
  readAt: new Date().toISOString(),
  overview: {
    totals: overview.totals,
    totalRowCount: overview.total_row_count,
    kinds: overview.kinds,
    uiKinds: overview.uiKinds,
    initialRows: overview.rows,
    requestKind: overview.requestKind,
    selectedKind: overview.selectedKind,
  },
  listsByKind: byKind,
  openKindTotal,
  totalListItems,
  itemCountMatchesOpenKindTotals: openKindTotal === totalListItems,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-t7-cem05-queues.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totals: report.overview.totals, openKindTotal, totalListItems, itemCountMatchesOpenKindTotals: report.itemCountMatchesOpenKindTotals, byKind: Object.fromEntries(Object.entries(byKind).map(([kind, value]) => [kind, value.count])) })}\n`)
