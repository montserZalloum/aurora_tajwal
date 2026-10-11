import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 overlong-pair resolution refuses a non-Phosphate QA database.')
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string; cases_covered: string[] }> }
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliases = new Set(cohort.employees.map(person => person.alias))
const casesByAlias = new Map(cohort.employees.map(person => [person.alias, person.cases_covered]))
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const aliasBySql = Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && aliases.has(entry[0]))
const caseSql = aliasBySql.map(([alias, name]) => `WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const allowedNames = aliasBySql.map(([, name]) => quote(name)).join(',')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const decisions: Array<Record<string, unknown>> = []
const persist = () => {
  const safe = {
    screen: 'T-7', actorRole: 'project_manager', decision: 'acknowledged only after verified T-6 source correction',
    reviewedItemCount: decisions.length, decisions: decisions.sort((a, b) => String(a.alias).localeCompare(String(b.alias)) || String(a.date).localeCompare(String(b.date))),
    source: 'shared T-7 list/open/resolve actions; read-only alias/date join; internal row keys used only in memory',
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/over20h-hold-decisions.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
}
try {
  const page = await loginAs(context, 'U-140', config)
  const kind = 'over_20h_span'
  const site = { siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }
  const first = await t7.listQueueByKind(page, { kind, ...site, page: 1 }, { config })
  const pageSize = Math.max(1, first.rows.length)
  const pageCount = Math.ceil(first.totalRowCount / pageSize)
  const rows = [...first.rows]
  for (let pageNumber = 2; pageNumber <= pageCount; pageNumber += 1) {
    rows.push(...(await t7.listQueueByKind(page, { kind, ...site, page: pageNumber }, { config })).rows)
  }
  for (const row of rows) {
    const id = String(row.id ?? '')
    let alias: string | null = null
    let date: string | null = null
    try {
      if (!id) throw new Error('missing_list_row_key')
      const detail = await t7.openItem(page, { id }, { config })
      const mappingSql = `SELECT COALESCE(json_agg(json_build_object('alias', CASE p.name_ar ${caseSql} ELSE NULL END, 'date', pp.entry_date::text, 'status', q.status, 'kind', q.kind, 'superseded', pp.superseded_by_pair_id IS NOT NULL, 'sourceSeconds', pp.duration_seconds, 'replacementSeconds', replacement.duration_seconds)),'[]'::json)::text FROM review_queue_item q JOIN punch_pair pp ON pp.id = q.subject_ref->>'punch_pair_id' JOIN person p ON p.id = pp.person_id LEFT JOIN punch_pair replacement ON replacement.id = pp.superseded_by_pair_id WHERE q.id=${quote(id)} AND p.name_ar=ANY(ARRAY[${allowedNames}])`
      const mapped = JSON.parse(readonlyQuery(mappingSql, { name: 'phos-d6-over20h-alias-date', config }).result.trim()) as Array<{ alias: string | null; date: string; status: string; kind: string; superseded: boolean; sourceSeconds: number | string; replacementSeconds: number | string | null }>
      if (mapped.length !== 1 || !mapped[0]?.alias || !aliases.has(mapped[0].alias)) throw new Error('unmapped_cohort_queue_item')
      const item = mapped[0]
      alias = item.alias
      date = item.date
      if (item.kind !== kind || item.status !== 'open' || detail.status !== 'open') throw new Error('queue_item_state_changed')
      if (!item.superseded || item.replacementSeconds === null) throw new Error('t6_source_correction_not_verified')
      if (!detail.admissible_resolutions.includes('acknowledged')) throw new Error('acknowledgement_not_admissible')
      const result = await t7.resolveItem(page, { resolution: 'acknowledged' }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error(`t7_http_${result.status}`)
      const beforeHours = Number(item.sourceSeconds) / 3600
      const afterHours = Number(item.replacementSeconds) / 3600
      decisions.push({ alias, cases: casesByAlias.get(alias) ?? [], date, kind, status: 'resolved_acknowledged', sourcePairHours: beforeHours.toFixed(4), correctedPairHours: afterHours.toFixed(4), correctionReason: 'RC-01 on T-6 replacement; original punches preserved as evidence' })
      process.stdout.write(`${alias} ${date} acknowledged after T-6 correction ${afterHours.toFixed(4)}h\n`)
    } catch (error) {
      decisions.push({ alias, ...(date ? { date } : {}), kind, status: 'blocked', class: error instanceof Error && (error as { kind?: string }).kind ? 'harness' : 'uncertain', reason: error instanceof Error ? (error as { kind?: string }).kind ?? error.name : 'UnknownError' })
      process.stdout.write(`${alias ?? 'unmapped'} ${date ?? 'date-unavailable'} blocked\n`)
    }
    persist()
  }
  process.stdout.write(`reviewed=${decisions.length} resolved=${decisions.filter(item => item.status === 'resolved_acknowledged').length}\n`)
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
