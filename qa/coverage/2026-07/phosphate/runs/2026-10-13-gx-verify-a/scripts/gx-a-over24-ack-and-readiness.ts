import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2, t7 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Over-24 acknowledgement refuses a non-main gx-qa-a database.')
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const runDir = resolve(config.runDir)
const dataDir = resolve(runDir, 'data')
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const censusPath = resolve(dataDir, 'july-readiness-census.json')
const outputPath = resolve(dataDir, 'gx-a-over24-ack-and-readiness.json')
const finalPath = resolve(outDir, 'gx-a-over24-ack-and-readiness.json')
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!staffPassword) throw new HarnessError('CONFIGURATION', 'Staff seed credential must be configured; value is never logged.')

function failure(error: unknown): Record<string, unknown> {
  const outer = error instanceof Error ? error : new Error(String(error))
  const cause = outer.cause instanceof Error ? outer.cause : undefined
  const safe = (value: string) => value.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, '[item-id-redacted]')
    .replace(/\u001b\[[0-9;]*m/g, '')
  return {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError || outer.name === 'TimeoutError' ? 'harness' : 'uncertain',
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : outer.name,
    message: safe(outer.message),
    causeName: cause?.name ?? null,
    causeMessage: cause ? safe(cause.message) : null,
  }
}
function alias(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
}
function workDateOf(row: Record<string, unknown>): string | null {
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const candidate = evidence.entry_date ?? evidence.work_date ?? subject.entry_date ?? subject.work_date
  return typeof candidate === 'string' ? candidate.slice(0, 10) : null
}
function itemKey(id: string): string { return createHash('sha256').update(id).digest('hex').slice(0, 12) }
function save(value: unknown): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(finalPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const census = JSON.parse(readFileSync(censusPath, 'utf8')) as { dates?: Array<{ date?: string }> }
const dates = (census.dates ?? []).map((row) => String(row.date ?? ''))
if (dates.length !== 31 || dates.some((date) => !/^2026-07-\d{2}$/.test(date))) throw new HarnessError('CONFIGURATION', 'The July census must contain exactly 31 dates.')
const out = {
  case: 'Acknowledge source-backed July over-24 alerts, then time current July readiness',
  database: config.expectedDb,
  actorAliases: { triage: 'U-140', readiness: 'U-121' },
  targetAliases: ['E04'],
  acknowledgementDates: ['2026-07-22', '2026-07-28', '2026-07-30'],
  acknowledgements: [] as Array<Record<string, unknown>>,
  readiness: [] as Array<Record<string, unknown>>,
}
if (existsSync(outputPath)) {
  try {
    const previous = JSON.parse(readFileSync(outputPath, 'utf8')) as { acknowledgements?: Array<Record<string, unknown>> }
    out.acknowledgements.push(...(previous.acknowledgements ?? []))
  } catch { /* preserve new run even if an earlier partial artifact was unreadable */ }
}
const browser = await launchBrowser(config)
const triageContext = await createContext(browser, { config, userId: 'U-140' })
const readinessContext = await createContext(browser, { config, userId: 'U-121' })
try {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  const triagePage = await loginAs(triageContext, 'U-140', config)
  const queue = await t7.listQueueByKind(triagePage, { kind: 'over_24h_person_day' }, { config })
  for (const date of out.acknowledgementDates) {
    if (out.acknowledgements.some((row) => row.date === date)) continue
    const matches = queue.rows.filter((row) => row.status === 'open'
      && alias(row.person_name_ar) === 'E04'
      && workDateOf(row as Record<string, unknown>) === date)
    const entry: Record<string, unknown> = { date, alias: 'E04', candidateCount: matches.length, status: 'not-attempted' }
    out.acknowledgements.push(entry)
    if (matches.length !== 1) {
      Object.assign(entry, { status: 'NON_PASS', class: 'uncertain', reason: 'T-7 did not list exactly one open matching alias/date item.' })
      save(out)
      continue
    }
    const itemId = String(matches[0]!.id ?? '')
    entry.itemKey = itemKey(itemId)
    try {
      const before = await t7.openDeepLinkedItem(triagePage, { id: itemId }, { config })
      const beforeDate = workDateOf(before as Record<string, unknown>)
      const beforeAlias = alias(before.person_name_ar)
      const allowed = Array.isArray(before.admissible_resolutions) ? before.admissible_resolutions.map(String) : []
      const controls = await t7.readResolutionControls(triagePage, {}, { config })
      const exactTarget = before.status === 'open' && beforeDate === date && beforeAlias === 'E04'
      const namedAcknowledgement = allowed.includes('acknowledged') && controls.some((label) => label.includes('إقرار'))
      Object.assign(entry, {
        before: { status: before.status ?? 'unknown', alias: beforeAlias, date: beforeDate },
        admissibleAcknowledgement: allowed.includes('acknowledged'),
        namedChoiceVisible: controls.some((label) => label.includes('إقرار')),
      })
      if (!exactTarget || !namedAcknowledgement) {
        Object.assign(entry, { status: 'NON_PASS', class: 'uncertain', reason: !exactTarget ? 'Opened item did not match exact open alias/date.' : 'Named acknowledgment choice was not offered.' })
        save(out)
        continue
      }
      const resolved = await t7.resolveItem(triagePage, { resolution: 'acknowledged' }, { config })
      const after = await t7.openDeepLinkedItem(triagePage, { id: itemId }, { config })
      Object.assign(entry, {
        status: resolved.status >= 200 && resolved.status < 300 && after.status === 'resolved' ? 'PASS' : 'NON_PASS',
        httpStatus: resolved.status,
        after: { status: after.status ?? 'unknown', alias: alias(after.person_name_ar), date: workDateOf(after as Record<string, unknown>) },
      })
      if (entry.status !== 'PASS') entry.class = 'uncertain'
    } catch (error) {
      Object.assign(entry, { status: 'NON_PASS', ...failure(error) })
    }
    save(out)
  }

  const readinessPage = await loginAs(readinessContext, 'U-121', config)
  for (const date of dates) {
    const started = performance.now()
    try {
      const value = await t2.readDailySheetReadiness(readinessPage, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
      const blockerKinds: Record<string, number> = {}
      const aliases = new Set<string>()
      for (const blocker of value.blockers) {
        blockerKinds[blocker.kind] = (blockerKinds[blocker.kind] ?? 0) + 1
        const found = alias(blocker.employee.display_name)
        if (found) aliases.add(found)
      }
      out.readiness.push({
        date,
        status: 'PASS',
        ready: value.ready,
        durationMs: Math.round(performance.now() - started),
        blockerCount: value.blockers.length,
        blockerKinds,
        aliases: [...aliases].sort(),
        signDisabled: value.signDisabled,
        panelBlockerCount: value.panelBlockerCount,
      })
    } catch (error) {
      out.readiness.push({ date, status: 'NON_PASS', durationMs: Math.round(performance.now() - started), ...failure(error) })
    }
    save(out)
  }
  const readinessRows = out.readiness
  const acknowledgementRows = out.acknowledgements
  const durations = readinessRows.flatMap((row) => typeof row.durationMs === 'number' ? [row.durationMs] : [])
  const sorted = [...durations].sort((a, b) => a - b)
  const medianMs = sorted.length ? sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2 : null
  ;(out as Record<string, unknown>).summary = {
    acknowledgements: acknowledgementRows.filter((row) => row.status === 'PASS').length,
    acknowledgementNonPasses: acknowledgementRows.filter((row) => row.status !== 'PASS').length,
    readinessDates: readinessRows.length,
    readinessPasses: readinessRows.filter((row) => row.status === 'PASS').length,
    readyDates: readinessRows.filter((row) => row.ready === true).length,
    blockedDates: readinessRows.filter((row) => row.ready === false).length,
    readinessNonPasses: readinessRows.filter((row) => row.status !== 'PASS').length,
    readinessDurationMs: { count: durations.length, median: medianMs, max: durations.length ? Math.max(...durations) : null, values: durations },
  }
  save(out)
} catch (error) {
  ;(out as Record<string, unknown>).runFailure = failure(error)
  save(out)
  throw error
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save(out)
  await closeContext(readinessContext)
  await closeContext(triageContext)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}
process.stdout.write(`${JSON.stringify((out as Record<string, unknown>).summary)}\n`)
