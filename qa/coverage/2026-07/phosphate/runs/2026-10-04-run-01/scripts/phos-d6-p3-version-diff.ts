import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-3 version comparison refuses a non-Phosphate QA database.')

const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0])); employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].to_h{|c|source=employees.find{|x|x['row']==c['salary_row']||x['dowam_sheet_row']==c['salary_row']};[c['alias'],source&&source['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasByName = new Map(Object.entries(nameByAlias).filter((row): row is [string, string] => typeof row[1] === 'string').map(([alias, name]) => [name, alias]))

function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    let text = value
    for (const [name, alias] of aliasByName) text = text.replaceAll(name, alias)
    return text
  }
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redact(child)]))
  return value
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let comparison: Awaited<ReturnType<typeof p3.readComparison>>
try {
  const page = await loginAs(context, 'U-104', config)
  comparison = await p3.readComparison(page, {
    before: { kind: 'payment', sequence: 3 },
    after: { kind: 'payment', sequence: 4 },
  }, { config, evidence: 'none' })
} finally {
  await closeContext(context)
  await browser.close()
}

const result = {
  screen: 'P-3 visible payment-version diff',
  before: comparison.before,
  after: comparison.after,
  totalRowCount: comparison.totalRowCount,
  totals: comparison.totals,
  rows: redact(comparison.rows),
  sourceRunAlias: 'version 4 for the corrected July attendance, daily rates, overtime and hire-date inputs',
  capturedAt: new Date().toISOString(),
}
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/p3-payment-version-diff.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ before: result.before, after: result.after, totalRowCount: result.totalRowCount, totals: result.totals })}\n`)
