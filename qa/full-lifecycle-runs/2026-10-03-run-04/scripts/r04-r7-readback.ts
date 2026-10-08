import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { r7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
const runDir = process.env.TAJWAL_E2E_RUN_DIR
if (config.expectedDb !== 'tajwal_qa_e2e_r04' || !runDir?.endsWith('2026-10-03-run-04')) throw new Error('R-7 read-back refuses a non-R04 environment.')
const links = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/e7-identity-links.json', 'utf8')) as Array<{ alias: string; jobNumber: string }>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const people = ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04']
  const results = []
  for (const alias of people) {
    const link = links.find(item => item.alias === alias)
    if (!link) throw new Error(`Private R04 alias map has no job number for ${alias}`)
    results.push({ alias, ...(await r7.readMatloub(page, { month: '2026-07', person: link.jobNumber }, { config, evidence: 'shot', evidenceKey: `R04-r7-${alias.toLowerCase()}` })) })
  }
  const output = { database: config.expectedDb, actor: 'U-104/payroll_accountant', period: '2026-07', results, expectedHours: { 'QA-E01': 168, 'QA-E02': 204, 'QA-E03': 168, 'QA-E04': 168 } }
  writeFileSync(`${runDir}/data/r7-roster-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
