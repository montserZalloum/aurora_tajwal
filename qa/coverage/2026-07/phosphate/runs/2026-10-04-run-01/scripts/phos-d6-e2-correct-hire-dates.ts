import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

// Run-specific recorder for the E-2 correction; the reusable write/read is in e2.correctHireDate.
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const aliases = ['E18', 'E20', 'E25', 'E39']
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-2 hire-date correction refuses a non-Phosphate QA database.')
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].select{|x|ARGV[2..].include?(x['alias'])}.map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};{alias:x['alias'],person:y&&y['name']}})`
const people = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, ...aliases], { encoding: 'utf8' })) as Array<{ alias: string; person: string | null }>
if (people.length !== aliases.length || people.some((row) => !row.person)) throw new Error('E-2 hire-date correction could not resolve all four cohort aliases.')
const reason = 'WORKAROUND: ملف يوليو لا يتضمن تاريخ التعيين؛ كان 2026-07-01 اتفاقاً اصطناعياً. نُثبت 2026-06-30 لتمثيل موظف قائم قبل شهر الرواتب، ونستبدله بتاريخ موثّق من العميل قبل الإنتاج.'
const rows: Array<Record<string, unknown>> = []
const save = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/hire-date-corrections.json`, `${JSON.stringify({ screen: 'E-2 basic details; HR U-133; shared correctHireDate action', rationale: reason, rows }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  for (const employee of people) {
    const first = await e2.correctHireDate(page, { person: employee.person!, hireDate: '2026-06-30', reason }, { config, evidence: 'none' })
    if (first.status !== 'unchanged' && (typeof first.status !== 'number' || first.status < 200 || first.status >= 300)) throw new Error(`E-2 hire-date correction failed for alias ${employee.alias}.`)
    const confirmation = await e2.correctHireDate(page, { person: employee.person!, hireDate: '2026-06-30', reason }, { config, evidence: 'none' })
    if (confirmation.status !== 'unchanged' || confirmation.previousHireDate !== '2026-06-30') throw new Error(`E-2 hire-date UI read-back failed for alias ${employee.alias}.`)
    rows.push({ alias: employee.alias, status: first.status === 'unchanged' ? 'already_corrected_by_smoke' : 'corrected', previous_hire_date: first.previousHireDate, hire_date: confirmation.previousHireDate, ui_readback: 'confirmed' })
    save()
    process.stdout.write(`${employee.alias} hire date corrected/read back through E-2\n`)
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
