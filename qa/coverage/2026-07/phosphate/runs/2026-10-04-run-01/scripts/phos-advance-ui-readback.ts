import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E25'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts JSON.generate({name:y&&y['name']})`
const personName = (JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as { name?: string }).name
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate' || !personName) throw new Error('Advance readback requires the guarded Phosphate QA cohort.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const installments = await p6.openInstallments(page, { person: personName, amount: '1000', status: 'disbursed' }, { config })
  const rows = installments.rows.map((text) => {
    const value = String(text).replace(/\s+/g, ' ').trim()
    return {
      period: value.match(/2026-\d{2}/)?.[0] ?? null,
      amounts: value.match(/\d+\.\d{2,4}/g) ?? [],
      status: /مستحق|مسدد|مدفوع|معلّق|قيد/.exec(value)?.[0] ?? null,
    }
  })
  const safe = { alias: 'E25', caseId: 'C14', status: 'read', installmentCount: rows.length, rows }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/advance-ui-readback.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
