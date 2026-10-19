// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t4, t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 T-7 match refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const nameByAlias = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : []))
function findDates(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const found: string[] = []
  for (const item of Object.values(value)) {
    if (typeof item === 'string') found.push(...[...item.matchAll(/2026-07-\d{2}/g)].map((match) => match[0]))
    else if (item && typeof item === 'object') found.push(...findDates(item))
  }
  return [...new Set(found)]
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const jobToAlias = new Map<string, string>()
  for (const alias of ['E20', 'E05']) {
    const name = nameByAlias.get(alias)
    if (!name) continue
    const person = await t4.readEmployeeMonth(page, { alias: name, month: '2026-07' }, { config, evidence: 'none' })
    const raw = person.raw as Record<string, unknown>
    if (typeof raw.job_no === 'string') jobToAlias.set(raw.job_no, alias)
  }
  const filtered = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
  const unfiltered = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, { config, evidence: 'none' })
  const candidateRows = unfiltered.rows.flatMap((row) => {
    const alias = jobToAlias.get(String(row.job_no ?? ''))
    const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
    const subjectDate = ['entry_date', 'date', 'day'].map((key) => subject[key]).find((value) => typeof value === 'string' && /^2026-07-\d{2}/.test(value))
    const dates = typeof subjectDate === 'string' ? [subjectDate.slice(0, 10)] : findDates(row)
    return alias ? dates.filter((date) => (alias === 'E20' && ['2026-07-10', '2026-07-12', '2026-07-23'].includes(date)) || (alias === 'E05' && date === '2026-07-22')).map((date) => ({ row, alias, date })) : []
  })
  const items: Array<Record<string, unknown>> = []
  for (const candidate of candidateRows) {
    const detail = await t7.openItem(page, { id: candidate.row.id }, { config, evidence: 'none' })
    items.push({
      queue_alias: `UNPAIRED-${candidate.alias}-${candidate.date.slice(-2)}`,
      alias: candidate.alias,
      date: candidate.date,
      status: detail.status,
      kind: detail.kind,
      admissible_resolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
      visible_controls: await t7.readResolutionControls(page, {}, { config, evidence: 'none' }),
    })
  }
  const result = {
    build_commit: buildCommit,
    actor_role: 'project_manager_reviewer',
    site_scoped_open_count: filtered.rows.length,
    unfiltered_open_count: unfiltered.rows.length,
    e20_site_scoped_matches: filtered.rows.filter((row) => jobToAlias.get(String(row.job_no ?? '')) === 'E20').length,
    target_items: items,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-unfiltered-t7-match.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
