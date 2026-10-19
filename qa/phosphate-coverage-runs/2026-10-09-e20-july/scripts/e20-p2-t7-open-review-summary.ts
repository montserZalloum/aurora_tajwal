// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read live T-7 review queues and controls for blocker context; no resolution submitted.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-7 review summary refuses a non-E20 clone.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : [],
))
const e04Name = reference.employees.find((item) => item.alias?.value === 'E04')?.name?.value
function datesIn(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const dates: string[] = []
  for (const part of Object.values(value)) {
    if (typeof part === 'string') dates.push(...[...part.matchAll(/2026-07-\d{2}/g)].map((match) => match[0]))
    else if (part && typeof part === 'object') dates.push(...datesIn(part))
  }
  return [...new Set(dates)]
}
const targetDates = new Set(['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-28', '2026-07-30'])
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const summaries: Array<Record<string, unknown>> = []
  const targetItems: Array<Record<string, unknown>> = []
  for (const kind of ['unpaired_punch', 'orphan_out', 'over_20h_span', 'over_24h_person_day']) {
    const scoped = await t7.listQueueByKind(page, { kind, siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
    const list = await t7.listQueueByKind(page, { kind }, { config, evidence: 'none' })
    summaries.push({
      kind,
      site_scoped_rows: scoped.rows.length,
      site_scoped_open_rows: scoped.rows.filter((row) => row.status === 'open').length,
      unfiltered_rows: list.rows.length,
      unfiltered_open_rows: list.rows.filter((row) => row.status === 'open').length,
    })
    for (const row of list.rows) {
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      const alias = aliasByName.get(String(row.person_name_ar ?? '')) ??
        (e04Name && JSON.stringify(row).includes(e04Name) ? 'E04' : undefined)
      const dates = datesIn({ ...row, subject }).map((value) => value.slice(0, 10))
      if (alias !== 'E04' || row.status !== 'open' || !dates.some((date) => targetDates.has(date))) continue
      const detail = await t7.openDeepLinkedItem(page, { id: row.id }, { config, evidence: 'none' })
      const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
      targetItems.push({
        alias,
        date: dates.find((date) => targetDates.has(date)),
        kind,
        source_scope: 'unfiltered',
        status: detail.status,
        admissible_resolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
        visible_controls: await t7.readResolutionControls(page, {}, { config, evidence: 'none' }),
        evidence: Object.fromEntries(Object.entries(evidence).filter(([key, value]) =>
          ['duration_seconds', 'entry_date', 'unauthorised_seconds', 'policy', 'policy_note'].includes(key) &&
          (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'),
        )),
      })
    }
  }
  const output = { build_commit: buildCommit, database: config.expectedDb, actor_role: 'project_manager_reviewer', decision: 'read_only_triage', queue_counts: summaries, e04_items: targetItems }
  mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-p2-t7-open-review-summary.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
