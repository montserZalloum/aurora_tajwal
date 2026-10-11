// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only T-7 detail inspection for July readiness blockers; persist aliases and control labels only.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as t7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t7.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S1 T-7 inspection requires guarded DB A.')
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const names = JSON.parse(execFileSync('ruby', ['-e', "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]})", cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
const normalize = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/[\u200e-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
const aliasByNormalizedName = new Map(Object.entries(names).map(([alias, name]) => [normalize(name), alias]))
const aliasOf = (value: unknown) => {
  const name = normalize(value)
  const found = [...aliasByNormalizedName.entries()].filter(([key]) => key.length >= 5 && name.includes(key))
  return found.length === 1 ? found[0]![1] : 'outside_cohort'
}
const dateOf = (row: Record<string, any>) => {
  const ref = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref : {}
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence : {}
  return ref.entry_date ?? ref.date ?? evidence.entry_date ?? evidence.date ?? null
}
const focus = new Set(['E04', 'E12', 'E18', 'E37', 'E39'])
const kinds = ['unpaired_punch', 'orphan_out', 'over_20h_span', 'over_24h_person_day', 'unauthorised_overtime']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const rows: Array<Record<string, unknown>> = []
  for (const kind of kinds) {
    const queue = await t7.listQueueByKind(page, { kind }, { config })
    for (const item of queue.rows) {
      const alias = aliasOf(item.person_name_ar)
      const date = dateOf(item as Record<string, any>)
      if (!focus.has(alias)) continue
      const detail = await t7.openItem(page, { id: item.id }, { config })
      const labels = await t7.readResolutionControls(page, {}, { config })
      const subjectRef = detail.subject_ref && typeof detail.subject_ref === 'object' ? detail.subject_ref as Record<string, unknown> : {}
      const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
      const resolvedDate = date ?? subjectRef.entry_date ?? evidence.entry_date ?? evidence.entry_date_provisional ?? null
      rows.push({ alias, date: resolvedDate, kind, status: detail.status ?? null, admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [], visibleResolutionLabels: labels, subjectRefKeys: Object.keys(subjectRef).sort(), evidenceKeys: Object.keys(evidence).sort() })
    }
  }
  const result = { buildCommit, database: config.expectedDb, actorRole: 'project_manager', source: 'T-7 detail API and rendered controls; aliases only', rows }
  writeFileSync(`${config.runDir}/data/s1-t7-detail-inspection.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'project_manager', rowCount: rows.length, kinds: [...new Set(rows.map(row => row.kind))] })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
