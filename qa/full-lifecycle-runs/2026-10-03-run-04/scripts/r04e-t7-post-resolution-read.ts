import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04 T-7 reviewer refuses a non-R04 database.')
const actor = 'U-112'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const result = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, {
    config, evidence: 'shot', evidenceKey: 'R04E-T7-post-resolution-read',
  })
  const output = { database: config.expectedDb, actor, role: 'department_head', site: result.site, rowCount: result.rows.length, rows: result.rows }
  writeFileSync(`${runDir}/data/r04e-t7-post-resolution-queue.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
