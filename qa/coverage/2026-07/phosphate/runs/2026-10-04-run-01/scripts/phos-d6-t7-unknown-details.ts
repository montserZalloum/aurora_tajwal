import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const aliases = new Set(cohort.employees.map(row => row.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[y&&y['name'],x['alias']]}.to_a)`
const namePairs = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Array<[string, string]>
const aliasByName = new Map(namePairs)
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 unknown-badge detail read refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const listed = await t7.listQueueByKind(page, { kind: 'unknown_badge', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية', page: 1 }, { config })
  const results: Array<Record<string, unknown>> = []
  for (const row of listed.rows) {
    const detail = await t7.openItem(page, { id: row.id }, { config })
    const subject = detail.subject_ref && typeof detail.subject_ref === 'object' ? detail.subject_ref as Record<string, unknown> : {}
    const rawBadge = typeof subject.raw_badge === 'string' ? subject.raw_badge : ''
    const match = /^PHO-(E\d{2})$/.exec(rawBadge)
    const alias = match?.[1] && aliases.has(match[1]) ? match[1] : null
    const candidates = Array.isArray(detail.candidates) ? detail.candidates as Array<Record<string, unknown>> : []
    results.push({ alias, status: detail.status, admissibleResolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [], candidateCount: candidates.length, candidateAliases: candidates.map(candidate => aliasByName.get(String(candidate.name_ar ?? ''))).filter((value): value is string => Boolean(value)), evidenceKeys: Object.keys(detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}).sort() })
  }
  const safe = { screen: 'T-7 list/open shared actions; U-140; identifier, device and row keys kept in memory', totalRowCount: listed.totalRowCount, results }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/unknown-badge-t7-details.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify(safe) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
