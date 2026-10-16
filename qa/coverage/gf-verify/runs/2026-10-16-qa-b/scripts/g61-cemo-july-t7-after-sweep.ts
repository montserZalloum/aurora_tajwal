import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_g61'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-61 T-7 verification requires the guarded Cementra Other July clone on lane B ports.')
}
const sourceRun = path.join(config.worktree, 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01')
const world = JSON.parse(readFileSync(path.join(sourceRun, 'system/world-wc.json'), 'utf8')) as {
  scope: { site: { name: string } }
  contracts: Array<{ alias: string; sourceContractId: string }>
}
const actor = 'QA-GFVB-G61-SUPERVISOR'
const predecessorContractIds = new Set(world.contracts.map(row => row.sourceContractId))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let queue: { rows: Array<Record<string, any>>; kinds: unknown[]; site: string | null }
try {
  const page = await loginAs(context, actor, config)
  queue = await t7.listQueueByKind(page, { kind: 'roster_mismatch', siteName: world.scope.site.name }, {
    config,
    evidence: 'shot',
    evidenceKey: 'g61-t7-after-auto-close',
  })
} finally {
  await closeContext(context)
  await browser.close()
}

const septemberRows = queue.rows.filter(row => row.status === 'open'
  && (row.period === '2026-09' || row.subject_ref?.period === '2026-09'))
const predecessorRows = septemberRows.filter(row => predecessorContractIds.has(String(row.subject_ref?.employment_contract_id ?? '')))
const report = {
  database,
  gap: 'G-61',
  actor,
  siteName: world.scope.site.name,
  queueSiteId: queue.site,
  openRosterMismatchRowsLoaded: queue.rows.length,
  septemberOpenSuccessorRows: septemberRows.length,
  septemberOpenPredecessorRows: predecessorRows.map(row => ({ id: row.id, subjectRef: row.subject_ref })),
  kinds: queue.kinds,
  screenshot: 'screenshots/g61-t7-after-auto-close.png',
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g61-t7-after-auto-close.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-61 T-7 after boot sweep ${JSON.stringify({ database, openRosterMismatchRowsLoaded: queue.rows.length, septemberOpenSuccessorRows: septemberRows.length, septemberOpenPredecessorRows: predecessorRows.length })}\n`)
if (septemberRows.length !== 19 || predecessorRows.length !== 0) {
  throw new HarnessError('DATABASE', `T-7 should show 19 September successor warnings and no ended predecessor rows; received ${JSON.stringify({ september: septemberRows.length, predecessors: predecessorRows.length })}.`)
}
