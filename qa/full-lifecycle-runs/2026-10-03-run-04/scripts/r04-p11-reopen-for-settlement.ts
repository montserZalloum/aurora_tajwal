import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('R04 P-11 reopen refuses a non-R04 database.')
const period = { month: '2026-07', scope: 'QA Phosphate R04 Operations' }
const actor = 'U-140'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const response = await p11.reopen(page, {
    ...period,
    reason: 'إعادة فتح شهر مقفل',
    note: 'R04 settlement continuation: the payment version froze on P-11 approval. Reopen briefly for P-12 settlement and P-10 disbursement, then re-propose and approve close. No attendance or payroll inputs change.',
  }, { config, evidence: 'full', evidenceKey: 'R04-p11-reopen-for-settlement' })
  const result = { database: config.expectedDb, actor: 'U-140/project_manager', period, response }
  writeFileSync(`${config.runDir}/data/p11-reopen-for-settlement.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
