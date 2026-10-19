// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Resolve only source-verified E04 long-pair queue items through U-140's visible T-7 controls.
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
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-7 review decision refuses a non-E20 clone.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const nameByAlias = new Map(reference.employees.flatMap((item) => item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : []))
const aliasByName = new Map([...nameByAlias.entries()].map(([alias, name]) => [name, alias]))
const punchEvidence = JSON.parse(readFileSync(`${runDir}/data/e20-p2-remnant-punch-inspection.json`, 'utf8')) as {
  build_commit: string
  days: Array<{ alias: string; date: string; pairs: Array<{ inTime: string | null; outTime: string | null; durationSeconds: number | null }> }>
}
if (punchEvidence.build_commit !== buildCommit) throw new Error('T-6 evidence build does not match this decision run.')
const durationByDay = new Map(punchEvidence.days.map((day) => [`${day.alias}|${day.date}`, day.pairs[0]?.durationSeconds ?? null]))
const targetOver20 = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-28', '2026-07-30']
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
const preparerContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const reviewer = await loginAs(reviewerContext, 'U-140', config)
  const preparer = await loginAs(preparerContext, 'U-121', config)
  const e04Name = nameByAlias.get('E04')
  if (!e04Name) throw new Error('E04 source alias unavailable for in-memory T-4 match.')
  const e04Person = await t4.readEmployeeMonth(reviewer, { alias: e04Name, month: '2026-07' }, { config, evidence: 'none' })
  const e04JobNumber = typeof (e04Person.raw as Record<string, unknown>).job_no === 'string' ? String((e04Person.raw as Record<string, unknown>).job_no) : ''
  if (!e04JobNumber) throw new Error('T-4 did not supply the in-memory E04 match key.')

  await t7.listQueueByKind(reviewer, { kind: 'unpaired_punch', siteCode: 'PH-001', siteName: site }, { config, evidence: 'none' })
  const over20Queue = await t7.listQueueByKind(reviewer, { kind: 'over_20h_span', siteCode: 'PH-001', siteName: site }, { config, evidence: 'none' })
  const decisions: Array<Record<string, unknown>> = []
  for (const date of targetOver20) {
    const item = over20Queue.rows.find((row) => {
      const alias = String(row.job_no ?? '') === e04JobNumber ? 'E04' : aliasByName.get(String(row.person_name_ar ?? ''))
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
      return alias === 'E04' && String(subject.entry_date ?? evidence.entry_date ?? '').slice(0, 10) === date
    })
    const pairSeconds = durationByDay.get(`E04|${date}`)
    if (!item || item.status !== 'open' || pairSeconds === null || pairSeconds === undefined || pairSeconds <= 72_000) {
      throw new Error(`Could not verify exactly one open E04 long pair for ${date}; no decision was made for that item.`)
    }
    const detail = await t7.openItem(reviewer, { id: item.id }, { config, evidence: 'none' })
    const controls = await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' })
    const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions as string[] : []
    const evidence = detail.evidence && typeof detail.evidence === 'object' ? detail.evidence as Record<string, unknown> : {}
    if (detail.kind !== 'over_20h_span' || evidence.duration_seconds !== pairSeconds ||
      !admissible.includes('acknowledged') || !controls.includes('إقرار')) {
      throw new Error(`T-7 did not show an acknowledge control matching the T-6 pair for E04 ${date}; item left open.`)
    }
    const result = await t7.resolveItem(reviewer, { resolution: 'acknowledged' }, { config, evidence: 'none' })
    if (result.status < 200 || result.status >= 300) throw new Error(`E04 ${date} T-7 acknowledgement returned HTTP ${result.status}.`)
    decisions.push({
      alias: 'E04', date, kind: 'over_20h_span', queue_alias: `E04-20H-${date}`, pair_seconds: pairSeconds,
      decision: 'acknowledged', http_status: result.status,
      business_reason: 'T-6 showed this imported cross-midnight span as one existing pair with no clock correction submitted. U-140 acknowledged the review record; raw punches and pairing were left unchanged.',
    })
  }

  const over24Decisions: Array<Record<string, unknown>> = []
  for (const date of ['2026-07-28', '2026-07-30']) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site, department }, { config, evidence: 'none' })
    const blocker = readiness.blockers.find((item) => aliasByName.get(item.employee.display_name) === 'E04' && item.kind === 'over_24h_person_day')
    const pairSeconds = durationByDay.get(`E04|${date}`)
    if (!blocker?.resolution?.href || pairSeconds === null || pairSeconds === undefined || pairSeconds <= 86_400) {
      throw new Error(`T-2/T-6 did not verify E04's >24-hour review route for ${date}; no decision was made.`)
    }
    const itemId = new URL(blocker.resolution.href, config.appUrl).searchParams.get('item')
    if (!itemId) throw new Error(`T-2 did not provide a direct T-7 item for E04's >24-hour review on ${date}.`)
    const detail = await t7.openDeepLinkedItem(reviewer, { id: itemId }, { config, evidence: 'none' })
    const controls = await t7.readResolutionControls(reviewer, {}, { config, evidence: 'none' })
    const admissible = Array.isArray(detail.admissible_resolutions) ? detail.admissible_resolutions as string[] : []
    if (detail.kind !== 'over_24h_person_day' || detail.status !== 'open' ||
      !admissible.includes('acknowledged') || !controls.includes('إقرار')) {
      throw new Error(`T-7 did not offer acknowledgement for E04's >24-hour item on ${date}; it was left open.`)
    }
    const result = await t7.resolveItem(reviewer, { resolution: 'acknowledged' }, { config, evidence: 'none' })
    if (result.status < 200 || result.status >= 300) throw new Error(`E04 ${date} T-7 >24-hour acknowledgement returned HTTP ${result.status}.`)
    over24Decisions.push({
      alias: 'E04', date, kind: 'over_24h_person_day', queue_alias: `E04-24H-${date}`, pair_seconds: pairSeconds,
      decision: 'acknowledged', http_status: result.status,
      business_reason: 'T-6 showed the imported pair exceeded 24 hours as captured. U-140 acknowledged the review record; no punch was re-paired or time-corrected.',
    })
  }

  const targetDates = [...new Set([...targetOver20, '2026-07-28', '2026-07-30'])]
  const readinessAfter: Array<Record<string, unknown>> = []
  for (const date of targetDates) {
    const readiness = await t2.readDailySheetReadiness(preparer, { date, site, department }, { config, evidence: 'none' })
    readinessAfter.push({
      date, ready: readiness.ready, blocker_count: readiness.blockers.length,
      blockers: readiness.blockers.map((item) => ({ alias: aliasByName.get(item.employee.display_name) ?? 'unmapped', kind: item.kind })),
    })
  }
  const output = { build_commit: buildCommit, database: config.expectedDb, actors: ['U-140', 'U-121'], decisions, over24_decisions: over24Decisions, readiness_after: readinessAfter }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-p2-remnant-review-decisions.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} finally {
  await closeContext(reviewerContext)
  await closeContext(preparerContext)
  await browser.close()
}
