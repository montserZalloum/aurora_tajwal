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
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Blocking T-7 inspection refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : []))
const nameByAlias = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : []))
const targetKeys = new Set([
  'E04|2026-07-01', 'E04|2026-07-02', 'E04|2026-07-03', 'E04|2026-07-15', 'E04|2026-07-22', 'E04|2026-07-30',
  'E05|2026-07-10', 'E05|2026-07-12', 'E05|2026-07-23', 'E05|2026-07-27', 'E05|2026-07-28',
  'E12|2026-07-31',
])
const kinds = ['over_20h_span', 'over_24h_person_day', 'manual_attendance_missing', 'unpaired_punch', 'orphan_out']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

function findDates(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const found: string[] = []
  for (const item of Object.values(value)) {
    if (typeof item === 'string') found.push(...[...item.matchAll(/2026-07-\d{2}/g)].map((match) => match[0]))
    else if (item && typeof item === 'object') found.push(...findDates(item))
  }
  return [...new Set(found)]
}

try {
  const page = await loginAs(context, 'U-140', config)
  const output: Array<Record<string, unknown>> = []
  const over24Diagnostics: Array<Record<string, unknown>> = []
  let queueAlias = 0
  const aliasByJobNumber = new Map<string, string>()
  for (const alias of ['E04', 'E05']) {
    const name = nameByAlias.get(alias)
    if (!name) continue
    const personMonth = await t4.readEmployeeMonth(page, { alias: name, month: '2026-07' }, { config, evidence: 'none' })
    const raw = personMonth.raw as Record<string, unknown>
    if (typeof raw.job_no === 'string') aliasByJobNumber.set(raw.job_no, alias)
  }
  const bootstrap = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
  const activeKinds = new Set((bootstrap.kinds as Array<Record<string, unknown>>).map((row) => String(row.kind)))
  for (const kind of kinds.filter((value) => activeKinds.has(value))) {
    const list = await t7.listQueueByKind(page, { kind, siteCode: 'PH-001', siteName: 'الفوسفات — الشيدية' }, { config, evidence: 'none' })
    for (const row of list.rows) {
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      const alias = aliasByJobNumber.get(String(row.job_no ?? '')) ?? aliasByName.get(String(row.person_name_ar ?? ''))
      const subjectDate = ['entry_date', 'date', 'day'].map((key) => subject[key]).find((value) => typeof value === 'string' && /^2026-07-\d{2}/.test(value))
      const dates = typeof subjectDate === 'string' ? [subjectDate.slice(0, 10)] : findDates({ ...row, subject })
      if (kind === 'over_24h_person_day') {
        const summary: Record<string, unknown> = {
          alias: alias ?? 'other-unmapped',
          dates: [...new Set(dates)],
          status: row.status ?? 'unknown',
          subject_fields: Object.keys(subject).sort(),
          evidence_fields: Object.keys((row.evidence && typeof row.evidence === 'object' ? row.evidence : {}) as Record<string, unknown>).filter((key) => !/(id|name|employee|person|badge|code)$/i.test(key)).sort(),
        }
        if (row.status === 'open' && alias === 'E04' && dates.includes('2026-07-22')) {
          const detail = await t7.openItem(page, { id: row.id }, { config, evidence: 'none' })
          summary.status = detail.status ?? row.status
          summary.resolution_controls = await t7.readResolutionControls(page, {}, { config, evidence: 'none' })
          summary.admissible_resolutions = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : []
        }
        over24Diagnostics.push(summary)
      }
      for (const date of dates) {
        if (!alias || !targetKeys.has(`${alias}|${date}`)) continue
        queueAlias += 1
        const safeQueueAlias = `QB-${String(queueAlias).padStart(3, '0')}`
        if (row.status !== 'open') {
          output.push({ queue_alias: safeQueueAlias, alias, date, kind, status: row.status, resolution_controls: [] })
          continue
        }
        const detail = await t7.openItem(page, { id: row.id }, { config, evidence: 'none' })
        const controls = await t7.readResolutionControls(page, {}, { config, evidence: 'none' })
        const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
        output.push({
          queue_alias: safeQueueAlias,
          alias,
          date,
          kind,
          status: detail.status ?? row.status,
          resolution_controls: controls,
          admissible_resolutions: Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions : [],
          evidence_field_names: Object.keys(evidence).filter((key) => !/(id|name|employee|person|badge|code)$/i.test(key)).sort(),
        })
      }
    }
  }
  const result = { build_commit: buildCommit, actor_role: 'project_manager_reviewer', decision: 'read_only_triage', items: output, over24_queue_summary: over24Diagnostics }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-p2-remnant-t7-inspection.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
