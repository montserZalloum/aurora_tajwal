import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const aliases = ['E18', 'E20', 'E25', 'E39']
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-2 social security readback refuses a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].select{|x|ARGV[2..].include?(x['alias'])}.to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, ...aliases], { encoding: 'utf8' })) as Record<string, string | null>
const rows: Array<Record<string, unknown>> = []
const save = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/ss-enrolment-readback.json`, `${JSON.stringify({ screen: 'E-2 social security and compliance section; HR U-133; shared e2.readSsEnrolment action', rows }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  for (const alias of aliases) {
    const person = nameByAlias[alias]
    if (!person) throw new Error(`E-2 readback cannot resolve cohort alias ${alias}.`)
    const value = await e2.readSsEnrolment(page, { person }, { config })
    rows.push({ alias, enrolled: value.enrolled, registeredWage: value.registeredWage.trim(), enrolledFrom: value.enrolledFrom.trim() })
    save()
    process.stdout.write(`${alias} enrolled=${value.enrolled} registeredWage=${value.registeredWage.trim()} enrolledFrom=${value.enrolledFrom.trim()}\n`)
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
