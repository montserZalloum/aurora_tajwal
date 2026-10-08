import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Payroll audit refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const audit = await p2.runPayroll(page, {
    month: '2026-07', scope: 'QA Phosphate R04 Operations', stage: 'audit',
  }, { config, evidence: 'shot', evidenceKey: 'R04-payroll-audit-after-rest-acceptance' })
  const evidence = { database: config.expectedDb, actor: 'U-104/payroll_accountant', period: '2026-07', stage: 'audit', audit }
  await writeFile(`${config.runDir}/data/payroll-audit-after-rest-acceptance.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
