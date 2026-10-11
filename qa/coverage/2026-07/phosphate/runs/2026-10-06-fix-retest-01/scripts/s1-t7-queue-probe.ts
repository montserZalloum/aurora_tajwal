// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only T-7 queue inventory for T-2-linked blockers; raw ids/names stay in memory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t7.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('T-7 probe requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const pairs = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[y['name'],x['alias']]}.to_h)", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
function aliasFor(value: unknown): string {
  const candidate = normalize(String(value ?? ''))
  const match = Object.entries(pairs).filter(([name]) => { const key = normalize(name); return key.length >= 5 && (candidate === key || candidate.includes(key)) })
  return match.length === 1 ? match[0]![1] : 'outside_cohort'
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config })
try {
  const page = await loginAs(context, 'U-140', config)
  const output = [] as Array<Record<string, unknown>>
  for (const kind of ['unpaired_punch', 'orphan_out', 'over_20h_span', 'over_24h_person_day', 'unauthorised_overtime']) {
    const result = await t7.listQueueByKind(page, { kind }, { config })
    const rows = result.rows as Array<Record<string, any>>
    output.push({ kind, rowCount: rows.length, items: rows.map(row => ({ alias: aliasFor(row.person_name_ar ?? row.employee_name ?? row.subject), status: row.status ?? null, kind: row.kind ?? null, date: row.date ?? row.entry_date ?? row.effective_date ?? null, resolutionOptions: Array.isArray(row.resolutions) ? row.resolutions.map((x: any) => String(x.label ?? x.kind ?? '')).filter(Boolean) : undefined })) })
  }
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'project_manager', queues: output }
  writeFileSync(`${config.runDir}/data/s1-t7-queue-probe.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
