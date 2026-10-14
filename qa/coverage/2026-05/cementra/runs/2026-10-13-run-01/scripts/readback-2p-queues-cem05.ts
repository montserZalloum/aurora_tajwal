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
  throw new HarnessError('CONFIGURATION', 'CEM05 2-person T-7 read requires tajwal_qa_cem05_202605 and ports 3600/4773.')
}
const siteName = 'سمنترا — الراجحي'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const lists: Record<string, Awaited<ReturnType<typeof t7.listQueueByKind>>> = {}
try {
  const page = await loginAs(context, 'U-140', config)
  overview = await t7.readQueueOverview(page, { siteName }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t7-cem05-two-person-overview',
  })
  const visibleKinds = new Set(overview.uiKinds.map(({ kind }) => kind))
  const openKinds = overview.kinds.filter(kind => Number(kind.open_count ?? 0) > 0).map(kind => kind.kind)
  for (const kind of openKinds) {
    if (!visibleKinds.has(kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 API reports open ${kind}, but its UI kind rail entry is absent.`)
    lists[kind] = await t7.listQueueByKind(page, { kind, siteName }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const byKind = Object.fromEntries(Object.entries(lists).map(([kind, result]) => [kind, result.rows]))
const report = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-7 queue reader',
  siteName,
  purpose: 'Post two-person T-5 import check for M04 16h and M01 24h synthetic spans; separate from the one full-import queue read.',
  readAt: new Date().toISOString(),
  overview: { totals: overview.totals, totalRowCount: overview.total_row_count, kinds: overview.kinds, uiKinds: overview.uiKinds, rows: overview.rows },
  listsByKind: byKind,
  totalListItems: Object.values(byKind).reduce((sum, rows) => sum + rows.length, 0),
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-t7-two-person-queues-cem05.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, totals: report.overview.totals, kinds: report.overview.kinds.map(kind => ({ kind: kind.kind, open: kind.open_count })), lists: Object.fromEntries(Object.entries(byKind).map(([kind, rows]) => [kind, rows.length])) })}\n`)
