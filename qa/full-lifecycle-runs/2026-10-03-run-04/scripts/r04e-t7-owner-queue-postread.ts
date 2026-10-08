import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('R04E T-7 post-read refuses a non-R04E database.')
const actor = 'U-112'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const result = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, {
    config, evidence: 'shot', evidenceKey: 'R04E-T7-owner-queue-postread',
  })
  const julyOpen = result.rows.filter(row => row.status === 'open' && String(row.subject_ref?.entry_date ?? '').startsWith('2026-07-') && String(row.subject_ref?.entry_date ?? '') > '2026-07-01' && row.subject?.includes('QA-E0'))
  const output = { database: config.expectedDb, actor, role: 'department_head', site: result.site, queueRowCount: result.rows.length, julyOpenCount: julyOpen.length, julyOpen, rows: result.rows }
  writeFileSync(`${runDir}/data/r04e-t7-owner-queue-postread.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ database: output.database, actor, role: output.role, queueRowCount: output.queueRowCount, julyOpenCount: output.julyOpenCount, julyOpen })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
