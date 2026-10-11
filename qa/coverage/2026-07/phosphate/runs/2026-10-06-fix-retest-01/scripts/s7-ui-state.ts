// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only UI recovery probe; request IDs and employee names stay in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as a7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/a7.js'
import * as p5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p5.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 UI readback requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const schedule = await a7.readTypeTiers(page, { typeCode: 'ANNUAL' }, { config })
  const requests = await p5.readRequests(page, { person: names.E40, asOf: '2026-10-10' }, { config })
  const safeRequests = requests.map(({ leaveType, dateRange, status }) => ({ alias: 'E40', leaveType, dateRange, status }))
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', readOnly: true, annualTierSchedule: schedule, requests: safeRequests }
  writeFileSync(`${config.runDir}/data/s7-ui-state.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, tierCount: schedule.tiers.length, tierPercentages: schedule.tiers.map(tier => tier.percentage), requestCount: safeRequests.length, requestStatuses: safeRequests.map(row => row.status) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
