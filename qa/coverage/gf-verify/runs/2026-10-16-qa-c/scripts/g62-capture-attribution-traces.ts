import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t4, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('G-62 final attendance traces require the guarded gfvc Cementra July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const c07 = world.persons.find((person) => person.alias === 'C07')
if (!c07) throw new HarnessError('CONFIGURATION', 'G-62 T-4 readback requires the C07 alias.')

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
let attendance: Awaited<ReturnType<typeof t4.readEmployeeMonth>>
try {
  const page = await loginAs(hrContext, 'U-133', config)
  attendance = await t4.readEmployeeMonth(page, { alias: c07.jobNumber, month: '2026-07' }, {
    config, evidence: 'full', evidenceKey: 'g62-t4-c07-final-attribution',
  })
} finally {
  await closeContext(hrContext)
}
const projectManagerContext = await createContext(browser, { config, userId: 'U-140' })
let result: Record<string, unknown>
try {
  const page = await loginAs(projectManagerContext, 'U-140', config)
  const overview = await t7.readQueueOverview(page, { siteName: world.scope.site.name }, {
    config, evidence: 'full', evidenceKey: 'g62-t7-attribution-overview-final',
  })
  const ambiguousKind = overview.kinds.find((kind) => kind.kind === 'attribution_ambiguous')
  const uiHasAmbiguousKind = overview.uiKinds.some((kind) => kind.kind === 'attribution_ambiguous')
  const openAmbiguousCount = Number(ambiguousKind?.open_count ?? 0)
  let ambiguousRows = 0
  if (uiHasAmbiguousKind) {
    const ambiguous = await t7.listQueueByKind(page, { kind: 'attribution_ambiguous', siteName: world.scope.site.name }, {
      config, evidence: 'full', evidenceKey: 'g62-t7-ambiguous-queue-final',
    })
    ambiguousRows = ambiguous.rows.length
  }
  result = {
    database: config.expectedDb,
    actors: ['U-133 / HR for T-4', 'U-140 / project manager for T-7'],
    alias: c07.alias,
    period: '2026-07',
    t4: { rowCount: attendance.rows.length, totals: attendance.totals, visibleTotals: attendance.visibleTotals },
    t7: { openAmbiguousCount, uiHasAmbiguousKind, attributionAmbiguousRows: ambiguousRows, overviewRows: overview.rows.length },
    traces: ['traces/g62-t4-c07-final-attribution.zip', 'traces/g62-t7-attribution-overview-final.zip', 'traces/g62-t7-ambiguous-queue-final.zip'],
    readOnly: true,
  }
} finally {
  await closeContext(projectManagerContext)
  await browser.close()
}

mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g62-final-attribution-trace-reads.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
