import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

// Run-specific reader: drives shared P-8 trace action for the four missing-SS candidates.
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const aliases = ['E18', 'E20', 'E25', 'E39']
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-8 trace diagnosis refuses a non-Phosphate QA database.')

const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0])); employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].select{|c|ARGV[2..].include?(c['alias'])}.map do |c|
  source=employees.find{|x|x['row']==c['salary_row']||x['dowam_sheet_row']==c['salary_row']}
  raise 'missing source row' unless source
  { alias:c['alias'], person:source['name'] }
end)`
const people = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath, ...aliases], { encoding: 'utf8' })) as Array<{ alias: string; person: string }>
if (people.length !== aliases.length || new Set(people.map((entry) => entry.alias)).size !== aliases.length) throw new Error('P-8 trace diagnosis could not resolve all four cohort aliases.')

function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    let cleaned = value
    for (const entry of people) cleaned = cleaned.replaceAll(entry.person, entry.alias)
    return cleaned
      .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, '[record]')
      .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, '[record]')
  }
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redact(child)]))
  return value
}

const ssReadback = JSON.parse(readFileSync(`${runDir}/data/ss-enrolment-readback.json`, 'utf8')) as { rows: Array<{ alias: string; enrolled: boolean; registeredWage: string }> }
const enrolmentByAlias = new Map(ssReadback.rows.map((row) => [row.alias, row]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const rows: Array<Record<string, unknown>> = []
const save = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p8-ss-traces.json`, `${JSON.stringify({ screen: 'P-8 assessment and trace; Payroll U-104; shared readAssessmentTrace action', month: '2026-07', rows: redact(rows) }, null, 2)}\n`, { mode: 0o600 })
}

try {
  const page = await loginAs(context, 'U-104', config)
  for (const employee of people) {
    try {
      const value = await p8.readAssessmentTrace(page, { person: employee.person, month: '2026-07' }, { config, evidence: 'none' })
      const enrolment = enrolmentByAlias.get(employee.alias)
      rows.push({
        alias: employee.alias,
        status: 'read',
        enrolled: enrolment?.enrolled ?? null,
        registered_wage: enrolment?.registeredWage ?? null,
        assessment: value.assessment,
        steps: value.steps,
      })
    } catch {
      rows.push({ alias: employee.alias, status: 'blocked', reason: 'P-8 assessment row or visible trace unavailable' })
    }
    save()
    process.stdout.write(`${employee.alias} P-8 trace=${rows[rows.length - 1]?.status}\n`)
  }
} finally {
  save()
  await closeContext(context)
  await browser.close()
}
