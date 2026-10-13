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
  throw new HarnessError('CONFIGURATION', 'JPMC T-7 inspection requires the guarded working DB and 3580/4753 stack.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const details: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const kind of ['over_20h_span', 'over_16h_person_day']) {
    const queue = await t7.listQueueByKind(page, { kind }, { config })
    const openRows = queue.rows.filter((row) => row.status === 'open')
    for (const [index, row] of openRows.entries()) {
      const detail = await t7.openItem(page, { id: row.id }, {
        config,
        evidence: index === 0 && kind === 'over_20h_span' ? 'shot' : 'none',
        evidenceKey: index === 0 && kind === 'over_20h_span' ? 'stage1-t7-jpmc-over-20h-first-detail' : undefined,
      })
      const controls = await t7.readResolutionControls(page, {}, { config })
      details.push({ kind, id: row.id, listRow: row, detail, controls })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'U-140/project manager', details }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-t7-jpmc-long-shift-queue-details.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, count: details.length, samples: details.map(({ kind, id, controls, detail }) => ({ kind, id, controls, text: (detail as { renderedText?: string }).renderedText })) })}\n`)
