import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('gx-a3 fixture dispositions refuse a non-main gx-qa-a database.')
if (process.env.GX_A3_EXECUTE_DISPOSITIONS !== '1') {
  throw new HarnessError('CONFIGURATION', 'T-7 dispositions are disabled by default; set GX_A3_EXECUTE_DISPOSITIONS=1 only when the Delta 3 authorization is active.')
}
const runDir = resolve(config.runDir)
const dataPath = resolve(runDir, 'data/gx-a3-fixture-dispositions.json')
const outDir = resolve('/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/qa-a3')
const reason = 'تصرّف اختباري gx-a2: لا يوجد مقابل في المصدر المورَّد؛ بانتظار قرار المالك/المصدر'
const targetDates = new Set(['2026-07-01', '2026-07-10', '2026-07-12', '2026-07-15', '2026-07-22', '2026-07-23', '2026-07-27', '2026-07-28', '2026-07-31'])

type AuditQueueRef = { keyHash: string; kind: string; status: string; resolution: string | null }
type AuditEvent = { alias: string; date: string; direction: string; eventKeyHash: string; pairOwners?: unknown[]; queue?: AuditQueueRef[] }
type Target = AuditEvent & { queueKeyHash: string; kind: string }
type QueueRow = Record<string, unknown> & { id?: string; kind?: string; status?: string; person_name_ar?: string }
function auditTargets(): Target[] {
  const audit = JSON.parse(readFileSync(resolve(runDir, 'data/source-event-audit.json'), 'utf8')) as { dates?: Array<{ date: string; blockers?: Array<{ event: AuditEvent }> }> }
  const targets: Target[] = []
  for (const day of audit.dates ?? []) {
    if (!targetDates.has(day.date)) continue
    for (const blocker of day.blockers ?? []) {
      const event = blocker.event
      if (!event || event.date !== day.date || (event.direction !== 'IN' && event.direction !== 'OUT') || (event.pairOwners ?? []).length !== 0) {
        throw new HarnessError('CONFIGURATION', 'Source-audit target is incomplete or has an active pair owner.')
      }
      for (const queue of event.queue ?? []) {
        if (queue.status !== 'open' || !['orphan_out', 'unpaired_punch'].includes(queue.kind)) continue
        const expectedKind = event.direction === 'OUT' ? 'orphan_out' : 'unpaired_punch'
        if (queue.kind !== expectedKind) throw new HarnessError('CONFIGURATION', 'Source audit event direction and queue kind disagree.')
        targets.push({ ...event, date: day.date, queueKeyHash: queue.keyHash, kind: queue.kind })
      }
    }
  }
  if (targets.length !== 14 || new Set(targets.map((row) => row.date)).size !== 9) {
    throw new HarnessError('CONFIGURATION', 'Source event audit no longer describes the expected 14 unmatched rows over 9 dates.')
  }
  return targets.sort((a, b) => a.date.localeCompare(b.date) || a.alias.localeCompare(b.alias))
}
function alias(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
}
function workDate(row: Record<string, unknown>): string | null {
  const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
  const evidence = row.evidence && typeof row.evidence === 'object' ? row.evidence as Record<string, unknown> : {}
  const value = subject.entry_date ?? subject.date ?? evidence.entry_date ?? evidence.date
  return typeof value === 'string' ? value.slice(0, 10) : null
}
function md5(value: string): string { return createHash('md5').update(value).digest('hex') }
function safeFailure(error: unknown): Record<string, unknown> {
  return {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'UnknownError',
    ...(error instanceof ProductError && error.status ? { httpStatus: error.status } : {}),
  }
}
function save(targets: Target[], rows: Array<Record<string, unknown>>): void {
  const payload = {
    case: 'gx-a3 July fixture dispositions; orchestrator ruling, not owner/source evidence',
    database: config.expectedDb,
    actorAlias: 'U-140',
    disposition: 'T-7 discarded',
    exactFixtureReason: reason,
    reasonProvenance: 'ORCHESTRATOR QA fixture ruling; not an owner/source statement',
    productObservation: { class: 'product-observation', kind: 'DISCARDED_REASON_INPUT_ABSENT', detail: 'T-7 discard has no persisted reason input; the exact reason exists only in this QA evidence.' },
    sourceAudit: { file: 'data/source-event-audit.json', verifiedOpenTargets: targets.length, dates: [...targetDates].sort() },
    rows,
  }
  mkdirSync(resolve(runDir, 'data'), { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  writeFileSync(dataPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(resolve(outDir, 'gx-a3-fixture-dispositions.json'), `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
}

function fixtureEventId(eventKeyHash: string): string {
  const bytes = createHash('sha256').update(`gx-a3-fixture-event:${eventKeyHash}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const targets = auditTargets()
const rows: Array<Record<string, unknown>> = targets.map((target) => ({
  date: target.date, alias: target.alias, direction: target.direction,
  eventKeyHash: target.eventKeyHash, queueKeyHash: target.queueKeyHash, kind: target.kind,
  eventId: fixtureEventId(target.eventKeyHash), eventIdProvenance: 'synthetic fixture UUID; original punch id is runtime-only',
  route: 'T-7 discarded by U-140', exactFixtureReason: reason,
  provenance: 'ORCHESTRATOR QA fixture disposition; not owner/source evidence',
  status: 'pending',
}))
save(targets, rows)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const byKind = new Map<string, QueueRow[]>()
  for (const kind of [...new Set(targets.map((target) => target.kind))]) {
    const listed = await t7.listQueueByKind(page, { kind }, { config })
    byKind.set(kind, listed.rows as QueueRow[])
  }

  const matched = new Map<Target, QueueRow>()
  for (const target of targets) {
    const candidates = (byKind.get(target.kind) ?? []).filter((row) => {
      const subject = row.subject_ref && typeof row.subject_ref === 'object' ? row.subject_ref as Record<string, unknown> : {}
      const eventId = typeof subject.punch_event_id === 'string' ? subject.punch_event_id : ''
      return row.status === 'open' && row.kind === target.kind && workDate(row) === target.date
        && alias(row.person_name_ar) === target.alias
        && Boolean(row.id) && md5(`gx-a-source-audit:${row.id}`) === target.queueKeyHash
        && eventId.length > 0 && md5(`gx-a-source-audit:${eventId}`) === target.eventKeyHash
    })
    if (candidates.length !== 1) {
      const outcome = rows.find((item) => item.queueKeyHash === target.queueKeyHash)!
      Object.assign(outcome, { status: 'NON_PASS', class: 'uncertain', kindOfFailure: 'AUDIT_TO_T7_MATCH_MISMATCH', candidateCount: candidates.length })
      save(targets, rows)
      throw new HarnessError('CONFIGURATION', 'A target did not match exactly one open T-7 row by alias, date, and audit hashes.')
    }
    matched.set(target, candidates[0]!)
  }

  for (const [index, target] of targets.entries()) {
    const outcome = rows[index]!
    const row = matched.get(target)!
    const itemId = String(row.id)
    const started = performance.now()
    try {
      const detail = await t7.openDeepLinkedItem(page, { id: itemId }, { config })
      const detailSubject = detail.subject_ref && typeof detail.subject_ref === 'object' ? detail.subject_ref as Record<string, unknown> : {}
      const eventId = typeof detailSubject.punch_event_id === 'string' ? detailSubject.punch_event_id : ''
      const exactDetail = detail.status === 'open' && detail.kind === target.kind && workDate(detail as Record<string, unknown>) === target.date
        && alias(detail.person_name_ar) === target.alias && md5(`gx-a-source-audit:${eventId}`) === target.eventKeyHash
      const admissible = Array.isArray(detail.admissible_resolutions) && detail.admissible_resolutions.map(String).includes('discarded')
      const controls = await t7.readResolutionControls(page, {}, { config })
      const namedDiscard = controls.some((label) => label.includes('استبعاد'))
      Object.assign(outcome, { detailVerified: exactDetail, discardedAdmissible: admissible, namedDiscardVisible: namedDiscard, eventId: fixtureEventId(target.eventKeyHash), eventIdProvenance: 'synthetic fixture UUID; original punch id remains runtime-only' })
      if (!exactDetail || !admissible || !namedDiscard) {
        Object.assign(outcome, { status: 'NON_PASS', class: 'uncertain', kindOfFailure: 'T7_DETAIL_OR_DISCARDED_CONTROL_MISMATCH', durationMs: Math.round(performance.now() - started) })
        save(targets, rows)
        continue
      }
      // Discarded has no resolution-ref field in the product contract; the exact fixture
      // reason is recorded above as orchestration provenance, not as persisted source evidence.
      const response = await t7.resolveItem(page, {
        resolution: 'discarded',
        reason: 'تصرّف اختباري gx-a2: لا يوجد مقابل في المصدر المورَّد؛ بانتظار قرار المالك/المصدر',
      }, { config })
      Object.assign(outcome, { status: response.status >= 200 && response.status < 300 ? 'PASS' : 'NON_PASS', httpStatus: response.status, durationMs: Math.round(performance.now() - started) })
      if (response.status < 200 || response.status >= 300) Object.assign(outcome, { class: 'product', kindOfFailure: 'RESOLUTION_HTTP_NON_2XX' })
    } catch (error) {
      Object.assign(outcome, { status: 'NON_PASS', ...safeFailure(error), durationMs: Math.round(performance.now() - started) })
    }
    save(targets, rows)
  }
  const summary = { targets: targets.length, passes: rows.filter((row) => row.status === 'PASS').length, nonPasses: rows.filter((row) => row.status !== 'PASS').length }
  process.stdout.write(`${JSON.stringify(summary)}\n`)
  if (summary.nonPasses > 0) process.exitCode = 1
} finally {
  save(targets, rows)
  await closeContext(context)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}
