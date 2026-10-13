import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, step } from '../../../../../../../tools/e2e/index.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import * as t4 from '../../../../../../../tools/e2e/actions/t4.js'
import * as t6 from '../../../../../../../tools/e2e/actions/t6.js'
import * as t2 from '../../../../../../../tools/e2e/actions/t2.js'
import * as t7 from '../../../../../../../tools/e2e/actions/t7.js'
import type { QueueItem } from '../../../../../../../tools/e2e/actions/t7.js'

const PERIOD = '2026-07'
const ORIGINAL_ALIASES = ['E05', 'E04', 'E20', 'E25', 'E37', 'E39'] as const
const ALIASES = ['QA-D01', 'QA-D02', 'D-NH', ...ORIGINAL_ALIASES] as const
const DERIVED_ALIASES = new Set(['QA-D01', 'QA-D02', 'D-NH'])
const ALIAS_SET = new Set<string>(ALIASES)
const QUEUE_KINDS = ['roster_mismatch', 'unauthorised_overtime'] as const
const config = loadConfig()

type QueueKind = typeof QUEUE_KINDS[number]
type DayFacts = {
  date: string
  payableSeconds: number
  actualSeconds: number | null
  deviceSeconds: number | null
  unauthorisedSeconds: number | null
  outOfRoster: boolean
  outOfRosterAccepted: boolean
  punchEventCount: number
  punchEventDigest: string
}
type SourceFacts = {
  alias: string
  monthActualSeconds: number
  monthPayableSeconds: number
  monthUnauthorisedSeconds: number
  days: DayFacts[]
  resolvedOvertimeCount: number
  resolvedOvertimeDigest: string
}
type QueueProbe = {
  kind: QueueKind
  itemId: string
  queueValue: number
  classifierValue: number
  field: 'actual_seconds' | 'unauthorised_seconds'
  rosterSeconds?: number
  toleranceSeconds?: number
}
type Candidate = {
  alias: string
  contractId: string
  day: DayFacts
  pair: Record<string, unknown>
  probes: Map<string, QueueProbe>
}

const report: Record<string, unknown> = {
  scenario: 'G23', label: 'DERIVED', database: config.expectedDb, actor: 'project_manager', period: PERIOD,
  classification: 'uncertain', result: 'not-run',
  paySourceOracle: 'The T-4 read action is recorded separately from usable numeric totals; this witness had no numeric T-4 totals, so SQL attendance/day-classification values prove the measurement. roster_mismatch actual_seconds is compared with the attendance payable-seconds aggregate. T-7 queue evidence is reviewer context and is never a payroll input.',
}

function originalClosedHistoryProof(): Record<string, unknown> | null {
  const artifact = 'data/gx-b2-g23-original-closed-history.json'
  try {
    const proof = JSON.parse(readFileSync(path.join(config.runDir, artifact), 'utf8')) as {
      result?: string
      start?: { resolvedItems?: number; resolvedOvertimeItems?: number; evidenceDigest?: string }
      afterAcceptance?: { resolvedItems?: number; resolvedOvertimeItems?: number; evidenceDigest?: string }
      checks?: { nonVacuousHistory?: boolean; sameCount?: boolean; sameClosedEvidenceDigest?: boolean }
    }
    const passed = proof.result === 'PASS'
      && proof.checks?.nonVacuousHistory === true
      && proof.checks?.sameCount === true
      && proof.checks?.sameClosedEvidenceDigest === true
      && Number(proof.start?.resolvedOvertimeItems) > 0
      && proof.start?.resolvedItems === proof.afterAcceptance?.resolvedItems
      && proof.start?.resolvedOvertimeItems === proof.afterAcceptance?.resolvedOvertimeItems
      && !!proof.start?.evidenceDigest
      && proof.start?.evidenceDigest === proof.afterAcceptance?.evidenceDigest
    if (!passed) return { artifact, result: 'unverified' }
    return {
      artifact,
      result: 'PASS',
      resolvedItems: proof.start?.resolvedItems,
      resolvedOvertimeItems: proof.start?.resolvedOvertimeItems,
      sameClosedEvidenceDigest: true,
      evidenceDigest: proof.start?.evidenceDigest,
    }
  } catch {
    return null
  }
}

report.originalResolvedHistoryProof = originalClosedHistoryProof()

function safeWrite(): void {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/gx-b2-g23-queue-refresh.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
}
function sqlString(value: string): string { return `'${value.replaceAll("'", "''")}'` }
function rowRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function asFinite(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
function aliasOf(item: QueueItem): string | null {
  // List rows may carry the alias in a nested subject/person projection rather
  // than the flat display fields. Inspect the serialized in-memory row so the
  // derived source-backed witnesses are not skipped before detail readback.
  const text = JSON.stringify(item)
  return ALIASES.find((alias) => text.includes(alias)) ?? null
}
function monthOf(item: QueueItem): string {
  const subject = rowRecord(item.subject_ref)
  return String(item.period ?? subject.period ?? subject.entry_date ?? '').slice(0, 7)
}
function open(item: QueueItem): boolean { return String(item.status ?? '').toLowerCase() !== 'resolved' }
function queueValue(item: QueueItem, kind: QueueKind): number | null {
  const evidence = rowRecord(item.evidence)
  return asFinite(evidence[kind === 'roster_mismatch' ? 'actual_seconds' : 'unauthorised_seconds'])
}
function ammanParts(instant: string): { date: string; clock: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return { date: `${values.year}-${values.month}-${values.day}`, clock: `${values.hour}:${values.minute}` }
}
function movedOut(pair: Record<string, unknown>, entryDate: string): { outClock: string; endsNextDay: boolean } | null {
  const outAt = typeof pair.out_at === 'string' ? pair.out_at : ''
  const inAt = typeof pair.in_at === 'string' ? pair.in_at : ''
  if (!outAt || !inAt || !Number.isFinite(Date.parse(outAt)) || !Number.isFinite(Date.parse(inAt))) return null
  const moved = ammanParts(new Date(Date.parse(outAt) - 60_000).toISOString())
  const start = ammanParts(inAt)
  // The product contract reserves this flag for equal clocks spelling exactly
  // 24 hours. An earlier OUT clock already crosses midnight without the flag.
  return { outClock: moved.clock, endsNextDay: moved.date > entryDate && moved.clock === start.clock }
}
function t4SafeMetrics(value: Awaited<ReturnType<typeof t4.readEmployeeMonth>>): Record<string, number> {
  const metrics: Record<string, number> = {}
  for (const [key, entry] of Object.entries(rowRecord(value.totals))) {
    if (!/(actual|payable|worked).*(second|hour)|(?:second|hour).*(actual|payable|worked)/i.test(key)) continue
    const number = asFinite(entry)
    if (number !== null) metrics[key] = number
  }
  return metrics
}
function safeError(error: unknown): { kind: string; status: number | null; code: string | null; stage?: string } {
  if (error instanceof ProductError) {
    const payload = rowRecord(error.payload)
    const nested = rowRecord(payload.error)
    const code = typeof payload.code === 'string' ? payload.code : typeof nested.code === 'string' ? nested.code : null
    return { kind: error.kind, status: error.status ?? null, code }
  }
  if (error instanceof HarnessError) {
    const message = error.message
    const stage = message.includes('queue row click failed') ? 'queue-row-click'
      : message.includes('did not become selected in the list') ? 'queue-row-selection'
        : message.includes('detail and resolution controls did not load') ? 'deep-link-panel-or-controls'
          : message.includes('detail response') ? 'detail-response-readback'
            : 'shared-action-or-ui-wait'
    return { kind: error.kind, status: null, code: null, stage }
  }
  return { kind: error instanceof Error ? error.name : 'UnknownError', status: null, code: null }
}
function resultClass(error: unknown): { result: string; classification: string; reason: string } {
  const detail = safeError(error)
  if (error instanceof ProductError && detail.status === 409 && /(?:DailySheetImmutable|PeriodFinal|AttendancePeriodImmutable)/i.test(detail.code ?? '')) {
    return { result: 'blocked', classification: 'environment', reason: 'Selected July source is final or immutable; no product conclusion.' }
  }
  if (error instanceof HarnessError) return { result: 'blocked', classification: 'harness', reason: 'Shared action or UI setup failure.' }
  if (error instanceof ProductError) return { result: 'fail', classification: 'product', reason: 'Unexpected product refusal during the T-6 replacement.' }
  return { result: 'blocked', classification: 'uncertain', reason: 'Unclassified setup or runtime outcome.' }
}

function readFacts(alias: string, contractId: string, suffix: string): SourceFacts {
  const contract = sqlString(contractId)
  const aliasLiteral = sqlString(alias)
  const monthQuery = `
    WITH days AS (
      SELECT ar.entry_date, ar.payable_seconds, ar.device_seconds, dc.actual_seconds, dc.unauthorised_overtime_seconds,
             ar.out_of_roster, (ar.out_of_roster_accepted_by IS NOT NULL) AS out_of_roster_accepted,
             (SELECT count(*)::int FROM punch_event pe
               WHERE pe.person_id = ar.person_id AND pe.entry_date_provisional = ar.entry_date) AS punch_event_count,
             (SELECT md5(coalesce(string_agg(pe.id || ':' || pe.punched_at::text || ':' || pe.punch_state || ':' || pe.cleaning_state,
                                     '|' ORDER BY pe.id, pe.punched_at), ''))
                FROM punch_event pe
               WHERE pe.person_id = ar.person_id AND pe.entry_date_provisional = ar.entry_date) AS punch_event_digest
        FROM attendance_record ar
        LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
       WHERE ar.employment_contract_id = ${contract}
         AND ar.entry_date >= DATE '${PERIOD}-01' AND ar.entry_date < DATE '2026-08-01'
    )
    SELECT jsonb_build_object(
      'alias', ${aliasLiteral},
      'monthActualSeconds', coalesce((SELECT sum(actual_seconds)::int FROM days), 0),
      'monthPayableSeconds', coalesce((SELECT sum(payable_seconds)::int FROM days), 0),
      'monthUnauthorisedSeconds', coalesce((SELECT sum(unauthorised_overtime_seconds)::int FROM days), 0),
      'days', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'date', entry_date::text, 'payableSeconds', payable_seconds,
          'actualSeconds', actual_seconds, 'deviceSeconds', device_seconds,
          'unauthorisedSeconds', unauthorised_overtime_seconds,
          'outOfRoster', out_of_roster, 'outOfRosterAccepted', out_of_roster_accepted,
          'punchEventCount', punch_event_count,
          'punchEventDigest', punch_event_digest
        ) ORDER BY entry_date) FROM days), '[]'::jsonb)
    )::text AS report
  `
  const source = JSON.parse(readonlyQuery(monthQuery, { name: `g23-${alias}-${suffix}-source` }).result) as Omit<SourceFacts, 'resolvedOvertimeCount' | 'resolvedOvertimeDigest'>
  const resolvedQuery = `
    SELECT jsonb_build_object(
      'count', count(*)::int,
      'digest', md5(coalesce(string_agg(
        q.id || ':' || q.status || ':' || q.evidence::text || ':' ||
        coalesce(q.resolution_kind, '') || ':' || coalesce(q.resolution_ref::text, '') || ':' || coalesce(q.resolution_note, ''),
        '|' ORDER BY q.id), ''))
    )::text AS report
      FROM review_queue_item q
     WHERE q.kind = 'unauthorised_overtime' AND q.status = 'resolved'
       AND q.person_id = (SELECT ec.person_id FROM employment_contract ec WHERE ec.id = ${contract})
       AND q.period = '${PERIOD}'
  `
  const resolved = JSON.parse(readonlyQuery(resolvedQuery, { name: `g23-${alias}-${suffix}-resolved-ot` }).result) as { count: number; digest: string }
  return {
    ...source,
    days: source.days ?? [],
    monthUnauthorisedSeconds: Number(source.monthUnauthorisedSeconds ?? 0),
    resolvedOvertimeCount: Number(resolved.count ?? 0),
    resolvedOvertimeDigest: String(resolved.digest ?? ''),
  }
}

function candidateKey(contractId: string, date: string): string { return `${contractId}:${date}` }
function probeKey(kind: QueueKind, itemId: string): string { return `${kind}:${itemId}` }
function classifierValue(facts: SourceFacts, kind: QueueKind, date: string): number | null {
  if (kind === 'roster_mismatch') return facts.monthPayableSeconds
  return asFinite(facts.days.find((day) => day.date === date)?.unauthorisedSeconds)
}

async function runDerivedOutOfRosterAcceptance(page: Awaited<ReturnType<typeof loginAs>>, openJuly: Map<QueueKind, QueueItem[]>): Promise<void> {
  const alias = 'QA-D01'
  const rosterRows = openJuly.get('roster_mismatch') ?? []
  const overtimeRows = openJuly.get('unauthorised_overtime') ?? []
  const targets = rosterRows.filter((item) => open(item) && monthOf(item) === PERIOD && aliasOf(item) === alias)
  if (targets.length !== 1) {
    report.result = 'blocked'; report.classification = 'environment'
    report.reason = `Expected one open July roster_mismatch item for ${alias}; found ${targets.length}.`
    return
  }

  const queueId = targets[0]!.id
  const beforeItem = await t7.openItem(page, { id: queueId }, { config })
  const subject = rowRecord(beforeItem.subject_ref)
  const contractId = typeof subject.employment_contract_id === 'string' ? subject.employment_contract_id : ''
  if (!open(beforeItem) || monthOf(beforeItem) !== PERIOD || beforeItem.kind !== 'roster_mismatch' || !contractId) {
    report.result = 'blocked'; report.classification = 'environment'
    report.reason = 'The QA-D01 July roster mismatch did not resolve to one open contract-scoped item.'
    return
  }

  const beforeFacts = readFacts(alias, contractId, 'd01-acceptance-before')
  const beforeDay = beforeFacts.days.find((day) => day.date === '2026-07-07')
  const beforeQueueValue = queueValue(beforeItem, 'roster_mismatch')
  const beforeRosterSeconds = asFinite(rowRecord(beforeItem.evidence).roster_seconds)
  const beforeToleranceSeconds = asFinite(rowRecord(beforeItem.evidence).tolerance_seconds)
  if (!beforeDay || !beforeDay.outOfRoster || beforeDay.outOfRosterAccepted || beforeDay.deviceSeconds !== 22_560 ||
      beforeQueueValue === null || beforeQueueValue !== beforeFacts.monthPayableSeconds ||
      beforeRosterSeconds === null || beforeToleranceSeconds === null) {
    report.result = 'blocked'; report.classification = 'environment'
    report.reason = 'QA-D01 July 7 is not the expected unaccepted, source-backed out-of-roster row or its open queue evidence does not match current attendance payable seconds.'
    report.before = {
      alias, date: '2026-07-07', outOfRoster: beforeDay?.outOfRoster ?? null,
      outOfRosterAccepted: beforeDay?.outOfRosterAccepted ?? null,
      deviceSeconds: beforeDay?.deviceSeconds ?? null,
      queueMeasurement: beforeQueueValue,
      monthAttendancePayableSeconds: beforeFacts.monthPayableSeconds,
      rosterSeconds: beforeRosterSeconds,
      toleranceSeconds: beforeToleranceSeconds,
    }
    return
  }

  let beforeT4: Awaited<ReturnType<typeof t4.readEmployeeMonth>> | null = null
  try { beforeT4 = await t4.readEmployeeMonth(page, { alias, month: PERIOD }, { config }) } catch { /* the source facts remain the primary oracle */ }
  const screenshotPath = (name: string) => path.join(config.runDir, 'screenshots', name)
  const captureMasked = async (name: string, rowTestId: string): Promise<boolean> => {
    try {
      const file = screenshotPath(name)
      await page.screenshot({ path: file, fullPage: true, mask: [page.getByTestId(rowTestId)] })
      chmodSync(file, 0o600)
      return true
    } catch { return false }
  }

  // Restore T-7 after the independent T-4 read, then preserve a masked checkpoint.
  await t7.openItem(page, { id: queueId }, { config })
  const beforeScreenshot = await captureMasked('g23-d01-queue-before-acceptance.png', 't7-row')
  let accepted: Awaited<ReturnType<typeof t2.acceptOutOfRosterViaDailySheet>> | null = null
  let acceptanceError: unknown = null
  try {
    accepted = await t2.acceptOutOfRosterViaDailySheet(page, {
      alias, date: '2026-07-07', siteName: 'الفوسفات — الشيدية', departmentName: 'قسم QA مشتق GX-B2',
      contractId,
    }, { config })
  } catch (error) { acceptanceError = error }

  if (acceptanceError || !accepted) {
    const detail = safeError(acceptanceError)
    const knownImmutable = acceptanceError instanceof ProductError && detail.status === 409 &&
      /(?:DailySheetImmutable|PeriodFinal|AttendancePeriodImmutable)/i.test(detail.code ?? '')
    report.result = knownImmutable ? 'blocked' : 'uncertain'
    report.classification = knownImmutable ? 'environment' : acceptanceError instanceof HarnessError ? 'harness' : 'uncertain'
    report.reason = 'T-2 did not confirm the derived out-of-roster acceptance; no queue-refresh conclusion was made.'
    report.acceptanceRefusal = detail
    report.before = {
      alias, date: '2026-07-07', queueItemWasOpen: true, queueMeasurement: beforeQueueValue,
      monthAttendancePayableSeconds: beforeFacts.monthPayableSeconds,
      rawPunchEventCount: beforeDay.punchEventCount,
      rawPunchEventDigest: beforeDay.punchEventDigest,
      resolvedOvertimeCount: beforeFacts.resolvedOvertimeCount,
      resolvedOvertimeEvidenceDigest: beforeFacts.resolvedOvertimeDigest,
      screenshotCaptured: beforeScreenshot,
    }
    return
  }

  const afterFacts = readFacts(alias, contractId, 'd01-acceptance-after')
  const afterDay = afterFacts.days.find((day) => day.date === '2026-07-07')
  const refreshedList = await t7.listQueueByKind(page, { kind: 'roster_mismatch' }, { config })
  const sameItemListed = refreshedList.rows.some((item) => item.id === queueId)
  const afterItem = await t7.openItem(page, { id: queueId }, { config })
  const afterQueueValue = queueValue(afterItem, 'roster_mismatch')
  const afterScreenshot = await captureMasked('g23-d01-queue-after-acceptance.png', 't7-row')
  let afterT4: Awaited<ReturnType<typeof t4.readEmployeeMonth>> | null = null
  try { afterT4 = await t4.readEmployeeMonth(page, { alias, month: PERIOD }, { config }) } catch { /* keep SQL and T-7 readbacks available */ }
  const resolvedOvertimeUnchanged = afterFacts.resolvedOvertimeCount === beforeFacts.resolvedOvertimeCount &&
    afterFacts.resolvedOvertimeDigest === beforeFacts.resolvedOvertimeDigest
  const sourcePunchEventsUnchanged = !!afterDay && afterDay.punchEventCount === beforeDay.punchEventCount &&
    afterDay.punchEventDigest === beforeDay.punchEventDigest
  const evidence = rowRecord(afterItem.evidence)
  const afterRosterSeconds = asFinite(evidence.roster_seconds)
  const afterToleranceSeconds = asFinite(evidence.tolerance_seconds)
  const checks = {
    t2Accepted: accepted.status >= 200 && accepted.status < 300 && accepted.acceptedVisible,
    acceptanceStoredOnOutOfRosterRow: !!afterDay && afterDay.outOfRoster && afterDay.outOfRosterAccepted,
    attendancePayableIncreasedToSourceDuration: !!afterDay && afterDay.payableSeconds === afterDay.deviceSeconds &&
      afterDay.deviceSeconds === 22_560 && afterFacts.monthPayableSeconds - beforeFacts.monthPayableSeconds === 22_560,
    sameOpenQueueItemListed: sameItemListed && afterItem.id === queueId && open(afterItem),
    queueEvidenceMatchesAttendancePayable: afterQueueValue !== null && afterQueueValue === afterFacts.monthPayableSeconds,
    queueEvidenceUpdated: afterQueueValue !== null && afterQueueValue !== beforeQueueValue,
    monthlyRosterMismatchRemainsOpen: afterRosterSeconds === beforeRosterSeconds &&
      afterToleranceSeconds === beforeToleranceSeconds && afterQueueValue !== null &&
      Math.abs(afterQueueValue - afterRosterSeconds) > afterToleranceSeconds && open(afterItem),
    sourcePunchEventsUnchanged,
    resolvedOvertimeEvidenceUnchanged: resolvedOvertimeUnchanged,
    t4ActionCompleted: !!afterT4 && afterT4.month === PERIOD && afterT4.rows.length > 0,
  }
  report.selected = [{ alias, date: '2026-07-07', queueKinds: ['roster_mismatch'], control: 'T-2 out-of-roster acceptance' }]
  report.queueKindsPresent = [
    ...(rosterRows.length ? ['roster_mismatch'] : []),
    ...(overtimeRows.length ? ['unauthorised_overtime'] : []),
  ]
  report.queueKindCoverage = [
    { kind: 'roster_mismatch', openItemsForAllowedAliases: rosterRows.filter((item) => !!aliasOf(item)).length, sourceBackedCandidateAvailable: true, selected: true },
    { kind: 'unauthorised_overtime', openItemsForAllowedAliases: overtimeRows.filter((item) => !!aliasOf(item)).length, sourceBackedCandidateAvailable: false, selected: false },
  ]
  report.positiveWitness = {
    alias, date: '2026-07-07', actor: 'project_manager', acceptanceHttpStatus: accepted.status,
    sameQueueItemReadAfter: afterItem.id === queueId,
    before: {
      queueStatus: beforeItem.status ?? 'unknown', queueMeasurement: beforeQueueValue,
      monthAttendancePayableSeconds: beforeFacts.monthPayableSeconds,
      monthDayClassificationActualSeconds: beforeFacts.monthActualSeconds,
      targetDeviceSeconds: beforeDay.deviceSeconds, targetPayableSeconds: beforeDay.payableSeconds,
      targetOutOfRoster: beforeDay.outOfRoster, targetOutOfRosterAccepted: beforeDay.outOfRosterAccepted,
      targetPunchEventCount: beforeDay.punchEventCount, targetPunchEventDigest: beforeDay.punchEventDigest,
      resolvedOvertimeCount: beforeFacts.resolvedOvertimeCount,
      resolvedOvertimeEvidenceDigest: beforeFacts.resolvedOvertimeDigest,
      t4Metrics: beforeT4 && Object.keys(t4SafeMetrics(beforeT4)).length ? t4SafeMetrics(beforeT4) : null,
      t4NumericMetricsAvailable: !!beforeT4 && Object.keys(t4SafeMetrics(beforeT4)).length > 0,
      screenshotCaptured: beforeScreenshot,
    },
    after: {
      queueStatus: afterItem.status ?? 'unknown', sameItemListed,
      queueMeasurement: afterQueueValue, queueEvidenceDelta: afterQueueValue === null ? null : afterQueueValue - beforeQueueValue,
      monthAttendancePayableSeconds: afterFacts.monthPayableSeconds,
      monthAttendancePayableDelta: afterFacts.monthPayableSeconds - beforeFacts.monthPayableSeconds,
      monthDayClassificationActualSeconds: afterFacts.monthActualSeconds,
      targetDeviceSeconds: afterDay?.deviceSeconds ?? null, targetPayableSeconds: afterDay?.payableSeconds ?? null,
      targetOutOfRoster: afterDay?.outOfRoster ?? null, targetOutOfRosterAccepted: afterDay?.outOfRosterAccepted ?? null,
      targetPunchEventCount: afterDay?.punchEventCount ?? null, targetPunchEventDigest: afterDay?.punchEventDigest ?? null,
      resolvedOvertimeCount: afterFacts.resolvedOvertimeCount,
      resolvedOvertimeEvidenceDigest: afterFacts.resolvedOvertimeDigest,
      t4Metrics: afterT4 && Object.keys(t4SafeMetrics(afterT4)).length ? t4SafeMetrics(afterT4) : null,
      t4NumericMetricsAvailable: !!afterT4 && Object.keys(t4SafeMetrics(afterT4)).length > 0,
      screenshotCaptured: afterScreenshot,
    },
    checks,
  }
  const checksPass = Object.values(checks).every(Boolean)
  const unresolvedOvertimeItems = overtimeRows.filter((item) => !!aliasOf(item)).length
  report.result = checksPass ? unresolvedOvertimeItems === 0 ? 'pass' : 'blocked' : 'fail'
  report.classification = report.result === 'pass' ? 'pass' : checksPass ? 'environment' : 'product'
  report.reason = report.result === 'pass'
    ? 'The same open monthly roster mismatch refreshed from attendance payable seconds after derived T-2 acceptance; no July unauthorized-overtime item was present; raw punch events and resolved overtime evidence remained unchanged.'
    : checksPass
      ? 'The roster-mismatch positive witness passed, but an open unauthorized-overtime item was present and was not changed by this acceptance path.'
      : 'The accepted derived T-2 out-of-roster row did not produce the expected same-item evidence refresh or evidence-preservation checks.'
}

/** Imported attendance aggregates may keep punch_pair_id null while their effective device
 * pairs remain linked by person, contract, and date. Use T-6's active pair plus its actual
 * source-event rows as provenance instead of that optional aggregate pointer. */
function effectiveSourcePairs(
  read: { pairs: unknown[]; rows: unknown[] },
  contractId: string,
  date: string,
): Array<Record<string, unknown>> {
  const events = new Map<string, Record<string, unknown>>()
  for (const value of read.rows) {
    const row = rowRecord(value)
    if (typeof row.id === 'string') events.set(row.id, row)
  }
  return read.pairs.map(rowRecord).filter((pair) => {
    const inId = typeof pair.in_event_id === 'string' ? pair.in_event_id : ''
    const outId = typeof pair.out_event_id === 'string' ? pair.out_event_id : ''
    const inEvent = events.get(inId)
    const outEvent = events.get(outId)
    return pair.employment_contract_id === contractId && String(pair.entry_date ?? '') === date &&
      !pair.superseded_by_pair_id && inId.length > 0 && outId.length > 0 &&
      inEvent?.punch_state === 'check_in' && inEvent.cleaning_state === 'kept' &&
      outEvent?.punch_state === 'check_out' && outEvent.cleaning_state === 'kept' &&
      Number(pair.duration_seconds) > 60
  })
}

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'G23 refuses a database other than tajwal_qa_gx_b2.')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    const lists = new Map<QueueKind, Awaited<ReturnType<typeof t7.listQueueByKind>>>()
    for (const kind of QUEUE_KINDS) lists.set(kind, await t7.listQueueByKind(page, { kind }, { config }))
    const openJuly = new Map<QueueKind, QueueItem[]>()
    for (const kind of QUEUE_KINDS) {
      openJuly.set(kind, (lists.get(kind)!.rows).filter((item) => item.kind === kind && open(item) && monthOf(item) === PERIOD))
    }
    report.baselineCounts = {
      openJulyRosterMismatch: openJuly.get('roster_mismatch')!.length,
      openJulyUnauthorisedOvertime: openJuly.get('unauthorised_overtime')!.length,
    }
    const originalMismatchCount = openJuly.get('roster_mismatch')!.filter((item) => !DERIVED_ALIASES.has(aliasOf(item) ?? '')).length
    if (originalMismatchCount !== 9) {
      report.result = 'blocked'; report.classification = 'environment'
      report.reason = 'Expected original July roster-mismatch cohort is not present (9 open items); DERIVED rows may coexist.'
      return
    }

    if (openJuly.get('roster_mismatch')!.some((item) => open(item) && monthOf(item) === PERIOD && aliasOf(item) === 'QA-D01')) {
      await runDerivedOutOfRosterAcceptance(page, openJuly)
      return
    }

    const candidates = new Map<string, Candidate>()
    const sourceCache = new Map<string, SourceFacts>()
    const pairCache = new Map<string, Array<Record<string, unknown>>>()
    const orderedRows = QUEUE_KINDS.flatMap((kind) => openJuly.get(kind)!.map((item) => ({ kind, item, alias: aliasOf(item) })))
      .filter((entry): entry is { kind: QueueKind; item: QueueItem; alias: string } => !!entry.alias)
      .sort((a, b) => ALIASES.indexOf(a.alias as typeof ALIASES[number]) - ALIASES.indexOf(b.alias as typeof ALIASES[number]))

    for (const entry of orderedRows) {
      let detail: QueueItem
      try {
        detail = await t7.openItem(page, { id: entry.item.id }, { config })
      } catch (error) {
        const screenshotPath = path.join(config.runDir, 'screenshots/g23-queue-detail-failure.png')
        let screenshotCaptured = false
        try {
          await page.screenshot({
            path: screenshotPath,
            fullPage: true,
            mask: [page.locator('[data-testid="t7-row"], [data-testid="t7-detail"]')],
          })
          chmodSync(screenshotPath, 0o600)
          screenshotCaptured = true
        } catch { /* the original read failure remains primary */ }
        report.failurePoint = {
          phase: 'candidate-queue-detail-read',
          alias: entry.alias,
          kind: entry.kind,
          screenshot: screenshotCaptured ? 'screenshots/g23-queue-detail-failure.png' : null,
        }
        throw error
      }
      if (!open(detail) || monthOf(detail) !== PERIOD) continue
      const alias = aliasOf(detail) ?? entry.alias
      if (!ALIAS_SET.has(alias) || detail.kind !== entry.kind) continue
      const subject = rowRecord(detail.subject_ref)
      const contractId = typeof subject.employment_contract_id === 'string' ? subject.employment_contract_id : ''
      if (!contractId) continue
      const factsKey = `${alias}:${contractId}`
      let facts = sourceCache.get(factsKey)
      if (!facts) { facts = readFacts(alias, contractId, 'candidate'); sourceCache.set(factsKey, facts) }
      const value = queueValue(detail, entry.kind)
      const expectedMonth = entry.kind === 'roster_mismatch' ? facts.monthPayableSeconds : null
      if (entry.kind === 'roster_mismatch' && (value === null || value !== expectedMonth)) continue
      if (entry.kind === 'unauthorised_overtime' && value === null) continue
      const entryDate = String(subject.entry_date ?? rowRecord(detail.evidence).entry_date ?? '')
      const sourceDays = entry.kind === 'unauthorised_overtime'
        ? facts.days.filter((day) => day.date === entryDate && (day.unauthorisedSeconds ?? 0) > 60)
        : facts.days.filter((day) => day.payableSeconds > 60 && day.punchEventCount > 0)
      if (entry.kind === 'roster_mismatch') {
        const roster = asFinite(rowRecord(detail.evidence).roster_seconds)
        const tolerance = asFinite(rowRecord(detail.evidence).tolerance_seconds)
        if (roster === null || tolerance === null || Math.abs(value! - 60 - roster) <= tolerance) continue
      }
      if (entry.kind === 'unauthorised_overtime' && !entryDate) continue

      for (const day of sourceDays) {
        if (day.punchEventCount === 0) continue
        const pairKey = `${alias}:${contractId}:${day.date}`
        let pairs = pairCache.get(pairKey)
        if (!pairs) {
          const punchRead = await t6.readPunchesForPersonDay(page, { alias, date: day.date }, { config })
          pairs = effectiveSourcePairs(punchRead, contractId, day.date)
          pairCache.set(pairKey, pairs)
        }
        const deviceSeconds = asFinite(day.deviceSeconds)
        const pairSeconds = pairs.length === 1 ? asFinite(pairs[0]!.duration_seconds) : null
        if (pairs.length !== 1 || deviceSeconds === null || pairSeconds !== deviceSeconds || !movedOut(pairs[0]!, day.date)) continue
        const baseline = entry.kind === 'roster_mismatch' ? facts.monthActualSeconds : asFinite(day.unauthorisedSeconds)
        if (baseline === null || baseline !== value) continue
        const key = candidateKey(contractId, day.date)
        let candidate = candidates.get(key)
        if (!candidate) {
          candidate = { alias, contractId, day, pair: pairs[0]!, probes: new Map() }
          candidates.set(key, candidate)
        }
        const evidence = rowRecord(detail.evidence)
        candidate.probes.set(probeKey(entry.kind, detail.id), {
          kind: entry.kind,
          itemId: detail.id,
          queueValue: value!,
          classifierValue: baseline,
          field: entry.kind === 'roster_mismatch' ? 'actual_seconds' : 'unauthorised_seconds',
          ...(entry.kind === 'roster_mismatch' ? {
            rosterSeconds: asFinite(evidence.roster_seconds) ?? undefined,
            toleranceSeconds: asFinite(evidence.tolerance_seconds) ?? undefined,
          } : {}),
        })
      }
    }

    const candidatesSorted = [...candidates.values()].sort((a, b) => {
      const derivedOrder = Number(!DERIVED_ALIASES.has(a.alias)) - Number(!DERIVED_ALIASES.has(b.alias))
      if (derivedOrder) return derivedOrder
      const kindCount = b.probes.size - a.probes.size
      return kindCount || ALIASES.indexOf(a.alias as typeof ALIASES[number]) - ALIASES.indexOf(b.alias as typeof ALIASES[number])
    })
    const queueKindsPresent = QUEUE_KINDS.filter((kind) => orderedRows.some((entry) => entry.kind === kind))
    const selectedTargets: Candidate[] = []
    for (const kind of queueKindsPresent) {
      const target = candidatesSorted.find((candidate) => [...candidate.probes.values()].some((probe) => probe.kind === kind))
      if (target && !selectedTargets.some((current) => candidateKey(current.contractId, current.day.date) === candidateKey(target.contractId, target.day.date))) selectedTargets.push(target)
    }
    if (selectedTargets.length === 0) {
      report.result = 'blocked'; report.classification = 'environment'
      report.reason = 'No allowed July queue item has a source-pair-backed day whose queue measurement matches the current classifier. No source was changed.'
      report.queueKindsPresent = queueKindsPresent
      return
    }

    const operations: Array<Record<string, unknown>> = []
    report.selected = selectedTargets.map((candidate) => ({ alias: candidate.alias, date: candidate.day.date, queueKinds: [...new Set([...candidate.probes.values()].map((probe) => probe.kind))] }))
    report.queueKindsPresent = queueKindsPresent
    const candidateKinds = new Set(candidatesSorted.flatMap((candidate) => [...candidate.probes.values()].map((probe) => probe.kind)))
    const uncoveredKinds = queueKindsPresent.filter((kind) => !candidateKinds.has(kind))
    report.queueKindCoverage = queueKindsPresent.map((kind) => ({
      kind,
      openItemsForAllowedAliases: orderedRows.filter((entry) => entry.kind === kind).length,
      sourceBackedCandidateAvailable: candidateKinds.has(kind),
      selected: selectedTargets.some((candidate) => [...candidate.probes.values()].some((probe) => probe.kind === kind)),
    }))

    for (let index = 0; index < selectedTargets.length; index++) {
      const chosen = selectedTargets[index]!
      const beforeFacts = readFacts(chosen.alias, chosen.contractId, `before-${index + 1}`)
      const beforeT4 = await t4.readEmployeeMonth(page, { alias: chosen.alias, month: PERIOD }, { config })
      const dayBefore = beforeFacts.days.find((day) => day.date === chosen.day.date)
      if (!dayBefore) throw new HarnessError('AUTOMATION', 'T-6 target day disappeared from the classifier readback.')
      const beforeProbes: Array<QueueProbe> = []
      for (const oldProbe of chosen.probes.values()) {
        const detail = await t7.openItem(page, { id: oldProbe.itemId }, { config })
        const currentValue = queueValue(detail, oldProbe.kind)
        const measured = classifierValue(beforeFacts, oldProbe.kind, chosen.day.date)
        if (!open(detail) || monthOf(detail) !== PERIOD || currentValue === null || measured === null || currentValue !== measured) continue
        beforeProbes.push({ ...oldProbe, queueValue: currentValue, classifierValue: measured })
      }
      if (!beforeProbes.length) {
        operations.push({ alias: chosen.alias, date: chosen.day.date, result: 'blocked', classification: 'environment', reason: 'The selected queue witness no longer matches its classifier measurement before correction.' })
        continue
      }
      const punchRead = await t6.readPunchesForPersonDay(page, { alias: chosen.alias, date: chosen.day.date }, { config })
      const activePairs = effectiveSourcePairs(punchRead, chosen.contractId, chosen.day.date)
      const activePair = activePairs.find((pair) => String(pair.id) === String(chosen.pair.id))
      const moved = activePair ? movedOut(activePair, chosen.day.date) : null
      const sourcePairSeconds = activePair ? asFinite(activePair.duration_seconds) : null
      const deviceSecondsBefore = asFinite(dayBefore.deviceSeconds)
      if (!activePair || activePairs.length !== 1 || !moved || sourcePairSeconds === null || sourcePairSeconds !== deviceSecondsBefore) {
        operations.push({ alias: chosen.alias, date: chosen.day.date, result: 'blocked', classification: 'environment', reason: 'Selected source pair is no longer the unique active pair.' })
        continue
      }
      const oldDuration = asFinite(activePair.duration_seconds)
      const beforeSummary = {
        queueItems: beforeProbes.map((probe) => ({ kind: probe.kind, status: 'open', classifierMeasurement: probe.classifierValue, queueMeasurement: probe.queueValue })),
        monthQueueActualSeconds: beforeFacts.monthPayableSeconds,
        monthDayClassificationActualSeconds: beforeFacts.monthActualSeconds,
        monthAttendancePayableSeconds: beforeFacts.monthPayableSeconds,
        targetDayClassifierActualSeconds: dayBefore.actualSeconds,
        targetDayDeviceSeconds: dayBefore.deviceSeconds,
        targetDayUnauthorisedSeconds: dayBefore.unauthorisedSeconds,
        targetDayPayableSeconds: dayBefore.payableSeconds,
        targetDayPunchEventCount: dayBefore.punchEventCount,
        targetDayPunchEventDigest: dayBefore.punchEventDigest,
        resolvedOvertimeCount: beforeFacts.resolvedOvertimeCount,
        resolvedOvertimeEvidenceDigest: beforeFacts.resolvedOvertimeDigest,
        t4Metrics: Object.keys(t4SafeMetrics(beforeT4)).length ? t4SafeMetrics(beforeT4) : null,
        t4NumericMetricsAvailable: Object.keys(t4SafeMetrics(beforeT4)).length > 0,
        t4ActionCompleted: beforeT4.month === PERIOD && beforeT4.rows.length > 0,
      }
      let replacement: { status: number; json: unknown } | null = null
      let replacementError: unknown = null
      try {
        replacement = await step(
          page,
          {
            name: `G23 T-6 OUT correction by 60 seconds ${index + 1}`,
            actor: 'project_manager', screen: 'T-6', action: 'replace one payable pair',
            expected: 'T-6 accepts the derived correction or returns its exact immutable-source refusal',
            observed: (result, error) => error ? `T-6 refusal (${safeError(error).code ?? safeError(error).kind}).` : `HTTP ${result?.status ?? 'unknown'}.`,
          },
          () => t6.replaceExistingPair(page, {
            alias: chosen.alias,
            date: chosen.day.date,
            pairId: String(activePair.id),
            inClock: ammanParts(String(activePair.in_at)).clock,
            outClock: moved.outClock,
            endsNextDay: moved.endsNextDay,
            reasonName: 'تصحيح إداري',
            note: 'QA-derived one-variable G23 test: OUT shortened by 60 seconds; original punch events remain unchanged.',
          }, { config, evidence: 'none' }),
          config,
          { evidence: 'shot', evidenceKey: `g23-t6-one-minute-replacement-${index + 1}` },
        )
      } catch (error) { replacementError = error }

      if (replacementError) {
        const classified = resultClass(replacementError)
        const refusalAfter = readFacts(chosen.alias, chosen.contractId, `refusal-${index + 1}`)
        operations.push({
          alias: chosen.alias, date: chosen.day.date, result: classified.result, classification: classified.classification,
          reason: classified.reason, replacementRefusal: safeError(replacementError),
          sourcePunchEventsUnchanged: refusalAfter.days.find((day) => day.date === chosen.day.date)?.punchEventDigest === dayBefore.punchEventDigest,
          resolvedOvertimeEvidenceUnchanged: refusalAfter.resolvedOvertimeDigest === beforeFacts.resolvedOvertimeDigest,
        })
        report.operations = operations
        report.result = classified.result; report.classification = classified.classification; report.reason = classified.reason
        return
      }
      if (!replacement) {
        operations.push({ alias: chosen.alias, date: chosen.day.date, result: 'blocked', classification: 'uncertain', reason: 'T-6 returned neither a response nor a classified refusal.' })
        continue
      }

      const t6After = await t6.readPunchesForPersonDay(page, { alias: chosen.alias, date: chosen.day.date }, { config })
      const afterFacts = readFacts(chosen.alias, chosen.contractId, `after-${index + 1}`)
      const t4After = await t4.readEmployeeMonth(page, { alias: chosen.alias, month: PERIOD }, { config })
      const afterDay = afterFacts.days.find((day) => day.date === chosen.day.date) ?? null
      const refreshedLists = new Map<QueueKind, Awaited<ReturnType<typeof t7.listQueueByKind>>>()
      const afterProbeRows: Array<Record<string, unknown>> = []
      for (const probe of beforeProbes) {
        if (!refreshedLists.has(probe.kind)) refreshedLists.set(probe.kind, await t7.listQueueByKind(page, { kind: probe.kind }, { config }))
        const listed = refreshedLists.get(probe.kind)!.rows.some((item) => item.id === probe.itemId)
        const detail = await t7.openItem(page, { id: probe.itemId }, { config })
        const currentQueueValue = queueValue(detail, probe.kind)
        const currentClassifierValue = classifierValue(afterFacts, probe.kind, chosen.day.date)
        const measurementChanged = currentClassifierValue !== null && currentClassifierValue !== probe.classifierValue
        const queueEvidenceChanged = currentQueueValue !== null && currentQueueValue !== probe.queueValue
        const queueEvidenceFresh = currentQueueValue !== null && currentQueueValue === currentClassifierValue
        const stateExpectedOpen = probe.kind === 'roster_mismatch'
          ? probe.rosterSeconds !== undefined && probe.toleranceSeconds !== undefined && currentQueueValue !== null && Math.abs(currentQueueValue - probe.rosterSeconds) > probe.toleranceSeconds
          : (currentClassifierValue ?? 0) > 0
        const stateMatchesMeasurement = stateExpectedOpen ? open(detail) : String(detail.status ?? '').toLowerCase() === 'resolved'
        afterProbeRows.push({
          kind: probe.kind,
          status: detail.status ?? 'unknown',
          sameItemListed: listed,
          classifierMeasurementBefore: probe.classifierValue,
          classifierMeasurementAfter: currentClassifierValue,
          classifierDelta: currentClassifierValue === null ? null : currentClassifierValue - probe.classifierValue,
          queueMeasurementBefore: probe.queueValue,
          queueMeasurementAfter: currentQueueValue,
          queueEvidenceChanged,
          queueEvidenceFresh,
          updatedOnlyWhenMeasurementChanged: measurementChanged ? queueEvidenceChanged : !queueEvidenceChanged,
          stateMatchesMeasurement,
        })
      }
      const newActivePairs = effectiveSourcePairs(t6After, chosen.contractId, chosen.day.date)
      const newPair = newActivePairs.length === 1 ? newActivePairs[0]! : null
      const newDuration = newPair ? asFinite(newPair.duration_seconds) : null
      const deviceSecondsAfter = afterDay ? asFinite(afterDay.deviceSeconds) : null
      const punchUnchanged = afterDay?.punchEventCount === dayBefore.punchEventCount && afterDay?.punchEventDigest === dayBefore.punchEventDigest
      const resolvedUnchanged = afterFacts.resolvedOvertimeCount === beforeFacts.resolvedOvertimeCount && afterFacts.resolvedOvertimeDigest === beforeFacts.resolvedOvertimeDigest
      const checks = {
        replacementAccepted: replacement.status >= 200 && replacement.status < 300,
        activePairReducedBy60: oldDuration !== null && newDuration === oldDuration - 60 && newDuration === deviceSecondsAfter,
        everySameItemStillListed: afterProbeRows.every((probe) => probe.sameItemListed === true),
        everyEvidenceFreshOrCorrectlyUnchanged: afterProbeRows.every((probe) => probe.queueEvidenceFresh === true && probe.updatedOnlyWhenMeasurementChanged === true),
        everyStatusMatchesClassifier: afterProbeRows.every((probe) => probe.stateMatchesMeasurement === true),
        sourcePunchEventsUnchanged: punchUnchanged,
        resolvedOvertimeEvidenceUnchanged: resolvedUnchanged,
        t4Refreshed: t4After.month === PERIOD && t4After.rows.length > 0,
      }
      const measurementChangedCount = afterProbeRows.filter((probe) => Number(probe.classifierDelta ?? 0) !== 0).length
      const classifierDeltaMonth = afterFacts.monthPayableSeconds - beforeFacts.monthPayableSeconds
      const payableDelta = afterFacts.monthPayableSeconds - beforeFacts.monthPayableSeconds
      operations.push({
        alias: chosen.alias, date: chosen.day.date, result: Object.values(checks).every(Boolean) ? 'pass' : 'review',
        testedKinds: beforeProbes.map((probe) => probe.kind),
        before: beforeSummary,
        after: {
          replacementStatus: replacement.status,
          activePairDurationDeltaSeconds: oldDuration !== null && newDuration !== null ? newDuration - oldDuration : null,
          queueItems: afterProbeRows,
          monthQueueActualSeconds: afterFacts.monthPayableSeconds,
          monthDayClassificationActualSeconds: afterFacts.monthActualSeconds,
          monthAttendancePayableSeconds: afterFacts.monthPayableSeconds,
          monthClassifierActualDeltaSeconds: classifierDeltaMonth,
          monthAttendancePayableDeltaSeconds: payableDelta,
          targetDayClassifierActualSeconds: afterDay?.actualSeconds ?? null,
          targetDayDeviceSeconds: afterDay?.deviceSeconds ?? null,
          targetDayUnauthorisedSeconds: afterDay?.unauthorisedSeconds ?? null,
          targetDayPayableSeconds: afterDay?.payableSeconds ?? null,
          targetDayPunchEventCount: afterDay?.punchEventCount ?? null,
          targetDayPunchEventDigest: afterDay?.punchEventDigest ?? null,
          resolvedOvertimeCount: afterFacts.resolvedOvertimeCount,
          resolvedOvertimeEvidenceDigest: afterFacts.resolvedOvertimeDigest,
          t4Metrics: Object.keys(t4SafeMetrics(t4After)).length ? t4SafeMetrics(t4After) : null,
          t4NumericMetricsAvailable: Object.keys(t4SafeMetrics(t4After)).length > 0,
          t4ActionCompleted: t4After.month === PERIOD && t4After.rows.length > 0,
        },
        classifierMeasurementsChanged: measurementChangedCount,
        checks,
      })
      if (!Object.values(checks).every(Boolean)) {
        report.operations = operations
        report.result = 'fail'; report.classification = 'product'
        report.reason = 'Accepted T-6 replacement did not preserve source evidence or make each same queue item track only its cited classifier measurement.'
        return
      }
    }

    report.operations = operations
    const operationsWithPass = operations.filter((operation) => operation.result === 'pass').length
    const changedMeasurements = operations.reduce((sum, operation) => sum + Number(operation.classifierMeasurementsChanged ?? 0), 0)
    if (operationsWithPass !== selectedTargets.length) {
      report.result = 'blocked'; report.classification = 'environment'
      report.reason = 'A selected source pair or queue witness changed before its product correction; no complete G23 measurement.'
    } else if (uncoveredKinds.length > 0) {
      report.result = 'blocked'; report.classification = 'environment'
      report.reason = `Open ${uncoveredKinds.join(' and ')} queue evidence had no allowed source-pair-backed candidate; covered cases are reported separately.`
    } else if (changedMeasurements === 0) {
      report.result = 'blocked'; report.classification = 'environment'
      report.reason = 'The accepted corrections left every selected queue classifier measurement unchanged; no queue-refresh claim is made for capped or otherwise unchanged evidence.'
    } else {
      report.result = 'pass'; report.classification = 'pass'
      report.reason = 'Same open queue items tracked their own classifier measurements; unchanged measurements did not trigger evidence changes; source punches and resolved overtime evidence stayed intact.'
    }
  } finally {
    await closeContext(context)
    await browser.close()
    safeWrite()
  }
}

main().catch((error: unknown) => {
  const classified = resultClass(error)
  report.result = classified.result
  report.classification = classified.classification
  report.reason = classified.reason
  report.error = safeError(error)
  safeWrite()
  process.exitCode = 1
})
