// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2, t4, t7 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Cohort T-7 review refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const nameByAlias = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : []))
const aliasByName = new Map([...nameByAlias.entries()].map(([alias, name]) => [name, alias]))
const targetDates = ['2026-07-09', '2026-07-10', '2026-07-20', '2026-07-22', '2026-07-23', '2026-07-25']
const punchEvidence = JSON.parse(readFileSync(`${runDir}/data/blocking-cohort-punch-inspection.json`, 'utf8')) as {
  build_commit: string
  days: Array<{ alias: string; date: string; pairs: Array<{ durationSeconds: number | null }> }>
}
if (punchEvidence.build_commit !== buildCommit) throw new Error('T-6 evidence build does not match this action run.')
const durationByDay = new Map(punchEvidence.days.map((day) => [`${day.alias}|${day.date}`, day.pairs[0]?.durationSeconds ?? null]))
const browser = await launchBrowser(config)
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
try {
  const reviewer = await loginAs(reviewerContext, 'U-140', config)
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const e04Name = nameByAlias.get('E04')
  if (!e04Name) throw new Error('Source alias unavailable for E04.')
  const e04 = await t4.readEmployeeMonth(reviewer, { alias: e04Name, month: '2026-07' }, { config, evidence: 'none' })
  const e04Raw = e04.raw as Record<string, unknown>
  const e04JobNumber = typeof e04Raw.job_no === 'string' ? e04Raw.job_no : ''
  if (!e04JobNumber) throw new Error('T-4 did not supply the in-memory E04 job number needed for T-7 matching.')
  await t7.listQueueByKind(reviewer, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: site }, { config, evidence: 'none' })
  const queue = await t7.listQueueByKind(reviewer, { kind: 'over_20h_span', siteCode: 'PH-001', siteName: site }, { config, evidence: 'none' })
  const decisions: Array<Record<string, unknown>> = []
  for (const date of targetDates) {
    const item = queue.rows.find((row) => {
      const alias = String(row.job_no ?? '') === e04JobNumber ? 'E04' : aliasByName.get(String(row.person_name_ar ?? ''))
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
      return alias === 'E04' && String(subject.entry_date ?? evidence.entry_date ?? '').slice(0, 10) === date
    })
    if (!item || item.status !== 'open') {
      const safeCandidates = queue.rows.map((row) => {
        const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
        const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
        return {
          alias: String(row.job_no ?? '') === e04JobNumber ? 'E04' : aliasByName.get(String(row.person_name_ar ?? '')) ?? 'unmapped',
          entry_date: typeof (subject.entry_date ?? evidence.entry_date) === 'string' ? String(subject.entry_date ?? evidence.entry_date).slice(0, 10) : null,
          kind: row.kind,
          status: row.status,
        }
      }).filter((row) => row.alias === 'E04')
      throw new Error(`Expected one open E04 over-20 review item for ${date}; safe candidates=${JSON.stringify(safeCandidates)}.`)
    }
    const detail = await t7.openItem(reviewer, { id: item.id }, { config, evidence: 'none' })
    const controls = await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' })
    const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions as string[] : []
    if (detail.kind !== 'over_20h_span' || !admissible.includes('acknowledged') || !controls.includes('إقرار')) {
      throw new Error(`The T-7 acknowledgement route was not supported for E04 ${date}; item left open.`)
    }
    const result = await t7.resolveItem(reviewer, { resolution: 'acknowledged' }, { config, evidence: 'none' })
    if (result.status < 200 || result.status >= 300) throw new Error(`E04 ${date} T-7 acknowledgement returned HTTP ${result.status}.`)
    decisions.push({
      alias: 'E04',
      date,
      kind: 'over_20h_span',
      queue_alias: `E04-20H-${date}`,
      imported_pair_seconds: durationByDay.get(`E04|${date}`),
      decision: 'acknowledged',
      http_status: result.status,
      business_reason: 'The T-6 screen showed the imported long span as a single existing pair. The PM acknowledged the review item as captured; no events were discarded, re-paired, or time-corrected.',
    })
  }

  const day22 = await t2.readDailySheetReadiness(preparer, { date: '2026-07-22', site, department }, { config, evidence: 'none' })
  const over24 = day22.blockers.find((blocker) => aliasByName.get(blocker.employee.display_name) === 'E04' && blocker.kind === 'over_24h_person_day')
  let over24Decision: Record<string, unknown> | null = null
  if (over24?.resolution?.href) {
    const url = new URL(over24.resolution.href, config.appUrl)
    const itemId = url.searchParams.get('item')
    if (!itemId) throw new Error('T-2 did not provide the expected direct queue item for E04 over-24 review.')
    const detail = await t7.openItem(reviewer, { id: itemId }, { config, evidence: 'none' })
    const controls = await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' })
    const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions as string[] : []
    if (detail.kind !== 'over_24h_person_day' || detail.status !== 'open' || !admissible.includes('acknowledged') || !controls.includes('إقرار')) {
      throw new Error('The E04 over-24-hour item did not offer acknowledgement; it was left unchanged.')
    }
    const result = await t7.resolveItem(reviewer, { resolution: 'acknowledged' }, { config, evidence: 'none' })
    if (result.status < 200 || result.status >= 300) throw new Error(`E04 Jul22 over-24 acknowledgement returned HTTP ${result.status}.`)
    over24Decision = {
      alias: 'E04', date: '2026-07-22', kind: 'over_24h_person_day', queue_alias: 'E04-24H-2026-07-22',
      decision: 'acknowledged', http_status: result.status,
      business_reason: 'T-2 linked the critical >24 h person-day review to an open T-7 item. The PM acknowledged the imported attendance for the non-subject cohort employee; no E20 input changed.',
    }
  }

  const readinessAfter: Array<Record<string, unknown>> = []
  for (const date of targetDates) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site, department }, { config, evidence: 'none' })
    readinessAfter.push({
      date,
      ready: readiness.ready,
      blocker_count: readiness.blockers.length,
      blockers: readiness.blockers.map((blocker) => ({ alias: aliasByName.get(blocker.employee.display_name) ?? 'other-unmapped', kind: blocker.kind })),
    })
  }
  const output = { build_commit: buildCommit, actor_role: 'project_manager_reviewer', decisions, over24_decision: over24Decision, readiness_after: readinessAfter }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/cohort-over20-review-decisions.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(reviewerContext)
  await closeContext(preparerContext)
  await browser.close()
}
