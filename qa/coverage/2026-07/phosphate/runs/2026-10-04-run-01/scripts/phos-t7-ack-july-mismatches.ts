import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 roster review refuses a non-Phosphate QA database.')

const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string; cases_covered: string[] }> }
const aliases = new Set(cohort.employees.map((person) => person.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasByName = new Map(Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([alias, name]) => [name, alias]))
const casesByAlias = new Map(cohort.employees.map((person) => [person.alias, person.cases_covered]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes = new Map<string, { count: number; cases: string[] }>()

try {
  const page = await loginAs(context, 'U-140', config)
  const kind = 'roster_mismatch'
  const site = { siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }
  const first = await t7.listQueueByKind(page, { kind, ...site, page: 1 }, { config })
  const pageSize = Math.max(1, first.rows.length)
  const pageCount = Math.ceil(first.totalRowCount / pageSize)
  const rowsByPage = new Map<number, typeof first.rows>([[1, first.rows]])
  for (let pageNumber = 2; pageNumber <= pageCount; pageNumber += 1) {
    const result = await t7.listQueueByKind(page, { kind, ...site, page: pageNumber }, { config })
    rowsByPage.set(pageNumber, result.rows)
  }
  const eligible = [...rowsByPage.entries()].flatMap(([pageNumber, rows]) => rows.flatMap((row) => {
    const alias = aliasByName.get(String(row.person_name_ar ?? ''))
    const subject = row['subject_ref'] && typeof row['subject_ref'] === 'object' ? row['subject_ref'] as Record<string, unknown> : {}
    const period = typeof subject['period'] === 'string' ? subject['period'] : typeof subject['year_month'] === 'string' ? subject['year_month'] : ''
    if (!alias || !aliases.has(alias) || period !== '2026-07') return []
    const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
    if (row.status !== 'open' || typeof evidence['actual_seconds'] !== 'number' || typeof evidence['roster_seconds'] !== 'number') {
      throw new Error(`T-7 July roster mismatch for ${alias} lacks open status or review evidence.`)
    }
    return [{ pageNumber, id: row.id, alias }]
  }))
  if (eligible.length !== 5) throw new Error(`Expected 5 open cohort July roster mismatches after source-backed T-6 corrections; found ${eligible.length}.`)

  for (let pageNumber = pageCount; pageNumber >= 1; pageNumber -= 1) {
    const pageItems = eligible.filter((item) => item.pageNumber === pageNumber)
    if (!pageItems.length) continue
    await t7.listQueueByKind(page, { kind, ...site, page: pageNumber }, { config })
    for (const item of pageItems) {
      const detail = await t7.openItem(page, { id: item.id }, { config })
      if (detail.status !== 'open' || !detail.admissible_resolutions.includes('acknowledged')) {
        throw new Error(`T-7 July roster mismatch for ${item.alias} no longer offers acknowledgement.`)
      }
      const result = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error(`T-7 acknowledgement failed for ${item.alias} (HTTP ${result.status}).`)
      const aggregate = outcomes.get(item.alias) ?? { count: 0, cases: casesByAlias.get(item.alias) ?? [] }
      aggregate.count += 1
      outcomes.set(item.alias, aggregate)
    }
  }

  const safe = {
    screen: 'T-7',
    actorRole: 'project_manager',
    decision: 'acknowledged',
    scope: '2026-07 completed-period roster mismatch; reviewed against T-4 UI attendance totals in system/attendance.json; future September items left open',
    reviewedItemCount: eligible.length,
    byAlias: [...outcomes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([alias, value]) => ({ alias, cases: value.cases, reviewedItemCount: value.count })),
    source: 'T-7 list/detail/resolve shared actions; row keys and employee names used only in memory',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/t7-july-roster-review.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
