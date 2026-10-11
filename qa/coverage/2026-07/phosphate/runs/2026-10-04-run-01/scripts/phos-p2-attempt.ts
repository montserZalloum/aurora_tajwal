import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-2 payroll attempt refuses non-Phosphate QA DB.')
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string; cases_covered: string[] }> }
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasByName = new Map(Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([alias, name]) => [name, alias]))
const casesByAlias = new Map(cohort.employees.map((person) => [person.alias, person.cases_covered]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
function blockerSummary(items: unknown) {
  if (!Array.isArray(items)) return { itemCount: 0, kinds: {}, detailsShape: typeof items }
  const kinds: Record<string, number> = {}
  const safeItems: Array<Record<string, unknown>> = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const kind = typeof item.kind === 'string' ? item.kind : 'unknown'
    kinds[kind] = (kinds[kind] ?? 0) + 1
    const days = Array.isArray(item.days) ? item.days.filter((day): day is Record<string, unknown> => Boolean(day && typeof day === 'object')) : []
    const daysByAlias = new Map<string, Array<{ date: string | null; status: string | null }>>()
    let unmappedDayCount = 0
    for (const day of days) {
      const alias = typeof day.person_name_ar === 'string' ? aliasByName.get(day.person_name_ar) : undefined
      if (!alias) { unmappedDayCount += 1; continue }
      const rows = daysByAlias.get(alias) ?? []
      rows.push({
        date: typeof day.entry_date === 'string' ? day.entry_date : typeof day.date === 'string' ? day.date : null,
        status: typeof day.status === 'string' ? day.status : typeof day.reason === 'string' ? day.reason : null,
      })
      daysByAlias.set(alias, rows)
    }
    safeItems.push({
      kind,
      ...(typeof item.owner_role === 'string' ? { ownerRole: item.owner_role } : {}),
      ...(typeof item.halt_reason === 'string' ? { haltReason: item.halt_reason } : {}),
      ...(typeof item.day_count === 'number' ? { dayCount: item.day_count } : {}),
      ...(item.reason_counts && typeof item.reason_counts === 'object' ? { reasonCounts: item.reason_counts } : {}),
      ...(Array.isArray(item.days) ? {
        sampleDayCount: days.length,
        sampleDates: days.flatMap((day) => typeof day.entry_date === 'string' ? [day.entry_date] : []),
        unmappedDayCount,
        daysByAlias: [...daysByAlias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([alias, rows]) => ({ alias, cases: casesByAlias.get(alias) ?? [], days: rows })),
      } : {}),
    })
  }
  return { itemCount: safeItems.length, kinds, items: safeItems }
}

function classificationSummary(details: Record<string, unknown>) {
  const gaps = Array.isArray(details.gaps) ? details.gaps.filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object')) : []
  const byAlias = new Map<string, Array<{ date: string | null; gap: string }>>()
  let outsideCohortCount = 0
  for (const gap of gaps) {
    const alias = typeof gap.person_name_ar === 'string' ? aliasByName.get(gap.person_name_ar) : undefined
    if (!alias) { outsideCohortCount += 1; continue }
    const rows = byAlias.get(alias) ?? []
    rows.push({ date: typeof gap.date === 'string' ? gap.date : null, gap: typeof gap.gap === 'string' ? gap.gap : 'unknown' })
    byAlias.set(alias, rows)
  }
  return {
    status: typeof details.status === 'string' ? details.status : null,
    records: typeof details.records === 'number' ? details.records : null,
    missing: typeof details.missing === 'number' ? details.missing : null,
    stale: typeof details.stale === 'number' ? details.stale : null,
    halted: typeof details.halted === 'number' ? details.halted : null,
    unassessedDays: typeof details.unassessed_days === 'number' ? details.unassessed_days : null,
    totalGaps: typeof details.total_gaps === 'number' ? details.total_gaps : gaps.length,
    outsideCohortGapCount: outsideCohortCount,
    byAlias: [...byAlias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([alias, rows]) => ({
      alias,
      cases: casesByAlias.get(alias) ?? [],
      gaps: rows.sort((a, b) => String(a.date).localeCompare(String(b.date))),
    })),
  }
}
try {
  const page = await loginAs(context, 'U-104', config)
  const outcome = await p2.startPayment(page, { month: '2026-07', scope: 'الفوسفات' }, { config })
  let result: Record<string, unknown>
  if (outcome.refused) {
    const details = outcome.details as Record<string, unknown>
    result = { stage: 'payment', outcome: 'blocked', httpStatus: outcome.status, code: outcome.code, message: outcome.message, blockers: blockerSummary(details.items) }
  } else {
    const response = outcome.response as Record<string, unknown>
    result = { stage: 'payment', outcome: 'started', runId: response.run_id ?? response.id ?? null, sequence: response.sequence ?? null, runStatus: response.status ?? null }
  }
  mkdirSync(`${runDir}/system`, { recursive: true })
  writeFileSync(`${runDir}/system/payroll-attempt.json`, `${JSON.stringify({ period: '2026-07', departmentCode: 'PHOSPHATE', actorRole: 'payroll_accountant', ...result }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} catch (error) {
  const candidate = error as { kind?: unknown; status?: unknown; payload?: unknown; code?: unknown }
  const payload = candidate.payload && typeof candidate.payload === 'object' ? candidate.payload as Record<string, unknown> : {}
  const details = payload.details && typeof payload.details === 'object' ? payload.details as Record<string, unknown> : {}
  const result = {
    stage: 'payment', outcome: 'blocked',
    errorKind: typeof candidate.kind === 'string' ? candidate.kind : error instanceof Error ? error.name : 'UnknownError',
    ...(typeof candidate.status === 'number' ? { httpStatus: candidate.status } : {}),
    ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
    ...(typeof payload.messageAr === 'string' ? { message: payload.messageAr } : {}),
    blockers: blockerSummary(details.items),
    ...(payload.code === 'ClassificationIncomplete' ? { classification: classificationSummary(details) } : {}),
    detailKeys: Object.keys(details).sort(),
  }
  mkdirSync(`${runDir}/system`, { recursive: true })
  writeFileSync(`${runDir}/system/payroll-attempt.json`, `${JSON.stringify({ period: '2026-07', departmentCode: 'PHOSPHATE', actorRole: 'payroll_accountant', ...result }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
