import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { t7 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated T-7 read requires the guarded gfvc July world on ports 3743/4943.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let overview: Awaited<ReturnType<typeof t7.readQueueOverview>>
const byKind: Record<string, { openCount: number; listedCount: number; rows: unknown[] }> = {}
try {
  const page = await loginAs(context, 'U-140', config)
  overview = await t7.readQueueOverview(page, { siteName: 'سمنترا — الأقسام الأخرى' }, {
    config, evidence: 'shot', evidenceKey: 'integrated-t7-queue-overview-before-sheets',
  })
  const visibleKinds = new Set(overview.uiKinds.map(row => row.kind))
  for (const kind of overview.kinds) {
    const openCount = Number(kind.open_count ?? 0)
    if (openCount < 1) continue
    if (!visibleKinds.has(kind.kind)) throw new HarnessError('SELECTOR_NOT_FOUND', `T-7 reports ${openCount} open ${kind.kind} items without a visible kind rail.`)
    const list = await t7.listQueueByKind(page, { kind: kind.kind, siteName: 'سمنترا — الأقسام الأخرى' }, { config })
    byKind[kind.kind] = { openCount, listedCount: list.rows.length, rows: list.rows }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const result = {
  database: config.expectedDb, actor: 'U-140 / project manager', scope: 'سمنترا — الأقسام الأخرى',
  kinds: overview!.kinds, uiKinds: overview!.uiKinds, overviewRows: overview!.rows.length,
  byKind,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-queue-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS integrated T-7 queue read ${JSON.stringify({ database: result.database,
  openKinds: Object.fromEntries(Object.entries(byKind).map(([kind, value]) => [kind, { openCount: value.openCount, listedCount: value.listedCount }])) })}\n`)
