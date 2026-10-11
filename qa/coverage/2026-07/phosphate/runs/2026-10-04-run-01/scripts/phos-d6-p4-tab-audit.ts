import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

// Run-specific read-only audit: verify whether P-4's aggregate net spans sibling contracts.
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};{alias:x['alias'],person:y&&y['name']}})`
const people = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<{ alias: string; person: string }>
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-4 tab audit refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const rows: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-104', config)
  for (const employee of people) {
    const result = await p4.openPayslip(page, { person: employee.person, month: '2026-07' }, { config, evidence: 'none' })
    const contractTabs = result.tabs.filter((tab) => !tab.includes('السلب المجمّع للشخص'))
    rows.push({ alias: employee.alias, visible_contract_tabs: contractTabs.length, has_sibling_contract: contractTabs.length > 1 })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/p4-tab-audit.json`, `${JSON.stringify({ screen: 'P-4 openPayslip UI action; run-specific tab-count audit', rows }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(rows)}\n`)
