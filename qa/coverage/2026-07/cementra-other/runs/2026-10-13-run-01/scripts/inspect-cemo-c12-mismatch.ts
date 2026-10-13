import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO C12 queue inspection requires the guarded DB and 3590/4763 stack.')
}
const baseline = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cemo-queue-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; alias: string | null; period: string; evidence?: Record<string, unknown> }>
}
const item = baseline.items.find(row => row.kind === 'roster_mismatch' && row.alias === 'C12' && row.period === '2026-07')
if (!item) throw new HarnessError('CONFIGURATION', 'The one July C12 roster-mismatch queue item is absent from the baseline readback.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let detail: Awaited<ReturnType<typeof t7.openDeepLinkedItem>>
let controls: string[]
try {
  const page = await loginAs(context, 'U-140', config)
  detail = await t7.openDeepLinkedItem(page, { id: item.id }, { config, evidence: 'shot', evidenceKey: 'stage2-t7-cemo-c12-roster-mismatch-detail' })
  controls = await t7.readResolutionControls(page, {}, { config })
} finally {
  await closeContext(context)
  await browser.close()
}
const output = { database: config.expectedDb, actor: 'U-140/project_manager; read-only queue-detail inspection', item: { ...item, detail }, resolutionControls: controls }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-t7-cemo-c12-mismatch-detail.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ id: item.id, kind: detail.kind, admissible: detail.admissible_resolutions, controls, renderedText: detail.renderedText })}\n`)
