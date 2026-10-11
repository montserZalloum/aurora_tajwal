import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-9 probe refuses a non-phosphate QA database.')
const cohortPath = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'; c=JSON.parse(File.read(ARGV[0])); e=YAML.load_file(ARGV[1])['employees']; x=c['employees'].find{|r|r['alias']=='E18'}; p=e.find{|v|v['row']==x['salary_row']||v['dowam_sheet_row']==x['salary_row']}; puts JSON.generate({name:p['name']})`
const person = (JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as { name: string }).name
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const personResponses: Array<{ status: number; rows: number }> = []
  page.on('response', async (response) => {
    if (!new URL(response.url()).pathname.endsWith('/api/persons')) return
    const status = response.status()
    let rows = -1
    try { const body = await response.json() as { rows?: unknown[] }; rows = Array.isArray(body.rows) ? body.rows.length : -1 } catch {}
    personResponses.push({ status, rows })
  })
  try {
    const result = await e9.createPlan(page, {
      batch: 'PHOS-JUL26-OPENING-01', kind: 'leave_balance', person,
      sourceRef: 'PHOS-JUL26-E18-ANNUAL', leaveType: 'إجازة سنوية', days: '14.00', contractYearAnchor: '2026-01-01',
      note: 'J13 hours-to-days convention; 8 hours per day for July 2026 coverage.',
    }, { config, evidence: 'full', evidenceKey: 'PHOS-debug-E9-person-picker' })
    process.stdout.write(`PASS ${JSON.stringify({ status: result.status })}\n`)
  } catch (error) {
    const e = error as Error & { kind?: string; status?: number }
    process.stdout.write(`ERROR ${JSON.stringify({ name: e.name, kind: e.kind ?? null, status: e.status ?? null, personSearchResponses: personResponses })}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
