import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
const runDir = process.env.TAJWAL_E2E_RUN_DIR
if (config.expectedDb !== 'tajwal_qa_e2e_r04' || !runDir?.endsWith('2026-10-03-run-04')) throw new Error('T-1 preflight refuses a non-R04 environment.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const result = await t1.openPersonDay(page, {
    alias: '88162', date: '2026-07-04', siteName: 'QA Phosphate R04 Site', departmentName: 'QA Phosphate R04 Operations',
  }, { config })
  const output = { database: config.expectedDb, actor: 'U-140/project_manager', alias: 'QA-E02', jobNumber: '88162', ...result }
  writeFileSync(`${runDir}/data/t1-preflight.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally { await closeContext(context); await browser.close() }
