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
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-7 late overtime review refuses a non-Phosphate QA database.')

const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const aliases = new Set(cohort.employees.map((person) => person.alias))
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const targets = [
  { alias: 'E25', date: '2026-07-15' },
  { alias: 'E25', date: '2026-07-27' },
  { alias: 'E25', date: '2026-07-31' },
  { alias: 'E37', date: '2026-07-31' },
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const results: Array<Record<string, unknown>> = []
const persist = () => {
  const safe = {
    screen: 'T-7 shared list/open/resolve UI actions; accepted_unauthorised is a review acknowledgement and does not authorise or pay overtime.',
    actorRole: 'project_manager',
    results,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/t7-late-overtime-review.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
}

try {
  const page = await loginAs(context, 'U-140', config)
  for (const target of targets) {
    if (!aliases.has(target.alias) || !nameByAlias[target.alias]) throw new Error('A target alias is missing from the minimal UI cohort.')
    const list = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية', page: 1 }, { config })
    const pages = Math.ceil(list.totalRowCount / Math.max(1, list.rows.length))
    let match = list.rows.find((row) => row.person_name_ar === nameByAlias[target.alias] && JSON.stringify(row).includes(target.date))
    for (let current = 2; !match && current <= pages; current += 1) {
      const next = await t7.listQueueByKind(page, { kind: 'unauthorised_overtime', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية', page: current }, { config })
      match = next.rows.find((row) => row.person_name_ar === nameByAlias[target.alias] && JSON.stringify(row).includes(target.date))
    }
    if (!match) throw new Error(`T-7 no longer lists the expected ${target.alias} unauthorised overtime row for ${target.date}.`)
    const evidence = match.evidence && typeof match.evidence === 'object' ? match.evidence as Record<string, unknown> : {}
    if (evidence.policy_note !== 'no_authorisation') throw new Error(`T-7 ${target.alias} ${target.date} policy is not the expected no-authorisation rule.`)
    const detail = await t7.openItem(page, { id: match.id }, { config })
    if (detail.status !== 'open') throw new Error(`T-7 ${target.alias} ${target.date} row is no longer open.`)
    const result = await t7.resolveItem(page, { resolution: 'accepted_unauthorised' }, { config })
    if (result.status < 200 || result.status >= 300) throw new Error(`T-7 ${target.alias} ${target.date} returned HTTP ${result.status}.`)
    results.push({ alias: target.alias, date: target.date, kind: 'unauthorised_overtime', resolution: 'accepted_unauthorised', status: result.status })
    persist()
  }
  process.stdout.write(`Reviewed ${results.length} late T-7 unauthorised overtime items through the shared UI action.\n`)
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
