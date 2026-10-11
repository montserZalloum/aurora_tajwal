import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-1 visibility probe refuses a non-phosphate QA database.')
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0]))
employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].select { |c| ['E18','E39'].include?(c['alias']) }.map do |c|
  row=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  { alias:c['alias'], name:row['name'] }
end)`
const sourceRows = JSON.parse(execFileSync('ruby', ['-e', ruby,
  '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json',
  '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'], { encoding: 'utf8' })) as Array<{ alias: string; name: string }>
const browser = await launchBrowser(config)
const contexts = [
  { userId: 'U-133', label: 'HR' },
  { userId: 'U-152', label: 'Admin' },
]
try {
  for (const employee of sourceRows) {
    const safeName = employee.name.replaceAll("'", "''")
    const readback = readonlyQuery(`SELECT json_build_object(
      'personRows', count(DISTINCT p.id),
      'approvedRows', count(DISTINCT p.id) FILTER (WHERE p.status <> 'draft'),
      'contractRows', count(DISTINCT ec.id)
    ) FROM person p
    LEFT JOIN employment_contract ec ON ec.person_id=p.id
    WHERE p.name_ar='${safeName}'`, { name: `phos-person-count-${employee.alias}`, config })
    process.stdout.write(`DB ${employee.alias} ${readback.result}\n`)
  }
  for (const actor of contexts) {
    const context = await createContext(browser, { config, userId: actor.userId })
    try {
      const page = await loginAs(context, actor.userId, config)
      for (const employee of sourceRows) {
        try {
          const result = await e3.readContracts(page, { person: employee.name }, { config })
          process.stdout.write(`${actor.label} ${employee.alias} visible=true contractRows=${result.contracts.length}\n`)
        } catch (error) {
          const kind = error instanceof Error && 'kind' in error ? String((error as { kind: unknown }).kind) : error instanceof Error ? error.name : 'UnknownError'
          process.stdout.write(`${actor.label} ${employee.alias} visible=false errorKind=${kind}\n`)
        }
      }
    } finally { await closeContext(context) }
  }
} finally { await browser.close() }
