import { ulid } from 'ulid'
import {
  DEVICE_ALERT_KINDS,
  DEVICE_PULL_STATUSES,
  IMPORT_STATUSES,
  PAIRED_RATE_TARGET,
  QUEUE_KINDS,
  Dec,
  type AttendanceMetricsQuery,
  type AttendanceMetricsResponse,
  type DecimalValue,
  type DeviceAlertKind,
  type DevicePullStatus,
  type ImportStatus,
  type QueueAgeBuckets,
  type QueueKind,
  type QueueKindMetricRow,
  type QueueStatus,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { inTransaction } from '../../../platform/db/tx.js'
import { toBusinessDate } from '../../../platform/time.js'
import { scopedByLegalEntity } from './devices-support.js'
import { health } from './health.js'

/**
 * `GET /api/metrics/attendance` — PRD §7.7's business metrics (PD-333, `device.ts:780-933`).
 * The response states its own windows: `period` scopes the queue, quarantine and pairing
 * figures; `[window_start, window_end]` is the rolling 24 h ending at `generated_at` and
 * scopes only imports and device pulls. ONE transaction for the whole read (`health.ts`'s own
 * reasoning): every SQL figure below reads a consistent snapshot; the three silence counters
 * are `health()`'s own totals, measured by ITS `new Date()` a few ms after `generated_at`
 * rather than at the identical instant.
 */

/** `toBusinessDate(now).slice(0, 7)` — `pull.ts`'s own `currentPeriod`, copied rather than
 *  imported (that function is private there, and this module owes no import across it). */
function currentPeriod(now: Date): string {
  return toBusinessDate(now).slice(0, 7)
}

/** `[YYYY-MM-01T00:00:00+03:00, next-month-01T00:00:00+03:00)` — the `ammanMidnight` idiom
 *  `pull.ts`'s `pullWindowFor` uses: Jordan has run UTC+3 with no DST since October 2022, so
 *  this is a literal offset, never a tz-database lookup. */
function periodAmmanBounds(period: string): { start: string; end: string } {
  const [yearPart, monthPart] = period.split('-')
  const year = Number(yearPart)
  const month = Number(monthPart)
  const nextMonth = month === 12 ? 1 : month + 1
  const nextYear = month === 12 ? year + 1 : year
  return {
    start: `${period}-01T00:00:00+03:00`,
    end: `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01T00:00:00+03:00`,
  }
}

function zeroRecord<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>
}

/**
 * A four-place decimal string, TRUNCATED toward zero — `Money.toString()`'s own manual
 * padding, copied rather than reused (that method lives on `Money`, this value is a bare
 * ratio). Never `.toFixed()` (lint:money bans it on a `Decimal`); `toDecimalPlaces` returns a
 * VALUE, not a padded string (`grid-support.ts`'s own note — a whole number would render "1",
 * never "1.0000").
 */
function fourPlaces(value: DecimalValue): string {
  const truncated = value.toDecimalPlaces(4, Dec.ROUND_DOWN)
  const rendered = truncated.toString()
  const negative = rendered.startsWith('-')
  const digits = negative ? rendered.slice(1) : rendered
  const dot = digits.indexOf('.')
  const int = dot === -1 ? digits : digits.slice(0, dot)
  const frac = dot === -1 ? '' : digits.slice(dot + 1)
  return `${negative ? '-' : ''}${int}.${frac.padEnd(4, '0')}`
}

/** Nearest-rank percentile: the `ceil(q × n)`-th (1-based) of the ascending list. */
function nearestRank(sortedAscending: readonly number[], q: number): number {
  const n = sortedAscending.length
  if (n === 0) return 0
  const index = Math.min(Math.max(Math.ceil(q * n) - 1, 0), n - 1)
  return sortedAscending[index] ?? 0
}

function pairedRateOf(paired: number, punches: number): { paired_rate: string; target_rate: string; meets_target: boolean } {
  const paired_rate = punches === 0 ? '0.0000' : fourPlaces(new Dec(paired).div(punches))
  const meets_target = new Dec(paired_rate).greaterThanOrEqualTo(new Dec(PAIRED_RATE_TARGET))
  return { paired_rate, target_rate: PAIRED_RATE_TARGET, meets_target }
}

const ZERO_AGES: QueueAgeBuckets = { under_24h: 0, from_24h_to_48h: 0, from_48h_to_72h: 0, over_72h: 0 }

type QueueRawRow = {
  kind: QueueKind
  status: Exclude<QueueStatus, 'resolved'>
  due_at: Date | null
  detected_at: Date
  blocks_close: boolean
}

/**
 * A row per kind with an UNRESOLVED item, in `QUEUE_KINDS` order (PD-333). The period
 * predicate reads BOTH halves of the COALESCE — a row with `period` set wins on it even when
 * `detected_at` sits in another year. `site` (when given) narrows the same underlying set the
 * totals are summed from, so it narrows both.
 */
async function queueMetrics(
  tx: Tx,
  ctx: ScopeContext,
  period: string,
  site: string | null,
  generatedAt: Date,
): Promise<AttendanceMetricsResponse['queue']> {
  let base = {
    text: `SELECT kind, status, due_at, detected_at, blocks_close
             FROM review_queue_item
            WHERE status <> 'resolved'
              AND COALESCE(period, to_char(detected_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM')) = $1
              AND ($2::text IS NULL OR site_id = $2)`,
    values: [period, site] as unknown[],
  }
  base = scopedByLegalEntity(base, ctx, 'legal_entity_id')
  const { rows } = await tx.query<QueueRawRow>(base.text, base.values)

  const byKind = new Map<QueueKind, QueueRawRow[]>()
  for (const row of rows) {
    const list = byKind.get(row.kind) ?? []
    list.push(row)
    byKind.set(row.kind, list)
  }

  const kindRows: QueueKindMetricRow[] = []
  const totals = { open_items: 0, overdue_items: 0, blocking_close: 0, ages: { ...ZERO_AGES } }

  for (const kind of QUEUE_KINDS) {
    const items = byKind.get(kind)
    if (!items || items.length === 0) continue

    const ages: QueueAgeBuckets = { ...ZERO_AGES }
    let open = 0
    let deferred = 0
    let escalated = 0
    let overdue = 0
    let blockingClose = 0
    let oldestAgeSeconds: number | null = null

    for (const item of items) {
      if (item.status === 'open') open += 1
      else if (item.status === 'deferred') deferred += 1
      else if (item.status === 'escalated') escalated += 1

      if (item.due_at !== null && item.due_at.getTime() < generatedAt.getTime()) overdue += 1
      if (item.status === 'open' && item.blocks_close) blockingClose += 1

      if (item.status === 'open') {
        const ageSeconds = Math.floor((generatedAt.getTime() - item.detected_at.getTime()) / 1000)
        const ageHours = Math.floor(ageSeconds / 3600)
        if (ageHours < 24) ages.under_24h += 1
        else if (ageHours < 48) ages.from_24h_to_48h += 1
        else if (ageHours < 72) ages.from_48h_to_72h += 1
        else ages.over_72h += 1
        if (oldestAgeSeconds === null || ageSeconds > oldestAgeSeconds) oldestAgeSeconds = ageSeconds
      }
    }

    kindRows.push({
      kind,
      open,
      deferred,
      escalated,
      overdue,
      blocking_close: blockingClose,
      ages,
      oldest_age: oldestAgeSeconds === null ? null : { seconds: oldestAgeSeconds },
    })

    totals.open_items += open
    totals.overdue_items += overdue
    totals.blocking_close += blockingClose
    totals.ages.under_24h += ages.under_24h
    totals.ages.from_24h_to_48h += ages.from_24h_to_48h
    totals.ages.from_48h_to_72h += ages.from_48h_to_72h
    totals.ages.over_72h += ages.over_72h
  }

  return { rows: kindRows, total_row_count: kindRows.length, totals }
}

type QuarantineRawRow = { raw_badge: string; resolution_status: 'quarantined' | 'foreign_candidate'; created_at: Date }

/** By `punched_at`'s Amman bounds; `site` via `device.site_id` (`punch_event` carries none of
 *  its own). `oldest_first_seen_at` is `MIN(created_at)` over the QUARANTINED rows only — a
 *  `foreign_candidate` is INV-18's own, separately counted section. */
async function quarantineMetrics(
  tx: Tx,
  ctx: ScopeContext,
  bounds: { start: string; end: string },
  site: string | null,
): Promise<AttendanceMetricsResponse['quarantine']> {
  let base = {
    text: `SELECT pe.raw_badge, pe.resolution_status, pe.created_at
             FROM punch_event pe
             JOIN device d ON d.serial = pe.device_serial
            WHERE pe.punched_at >= $1::timestamptz AND pe.punched_at < $2::timestamptz
              AND pe.resolution_status IN ('quarantined', 'foreign_candidate')
              AND ($3::text IS NULL OR d.site_id = $3)`,
    values: [bounds.start, bounds.end, site] as unknown[],
  }
  base = scopedByLegalEntity(base, ctx, 'pe.legal_entity_id')
  const { rows } = await tx.query<QuarantineRawRow>(base.text, base.values)

  const quarantinedBadges = new Set<string>()
  const foreignBadges = new Set<string>()
  let quarantinedPunches = 0
  let oldest: Date | null = null
  for (const row of rows) {
    if (row.resolution_status === 'quarantined') {
      quarantinedPunches += 1
      quarantinedBadges.add(row.raw_badge)
      if (oldest === null || row.created_at.getTime() < oldest.getTime()) oldest = row.created_at
    } else {
      foreignBadges.add(row.raw_badge)
    }
  }

  return {
    quarantined_punches: quarantinedPunches,
    distinct_unknown_badges: quarantinedBadges.size,
    foreign_candidate_badges: foreignBadges.size,
    oldest_first_seen_at: oldest ? oldest.toISOString() : null,
  }
}

/**
 * Same bounds as quarantine. The universe is the RESOLVED KEPT punches
 * (`cleaning_state = 'kept' AND resolution_status = 'resolved'`, PD-333 amended) — a
 * quarantined or foreign-candidate punch names no person and belongs to the quarantine
 * section, never to this one. Paired = named by a `punch_pair`'s `in_event_id`/`out_event_id`
 * (`punches.service.ts:207-217`'s own predicate, PD-319) AND scoped to the SAME entity as the
 * punch (T27's blocker pattern) — the FK alone does not prove that: `in_event_id` resolves
 * against `punch_event(id, punched_at)` with no entity in the key, so a pair naming this
 * entity's event from another entity's row would otherwise flip the punch to paired.
 */
async function pairingMetrics(
  tx: Tx,
  ctx: ScopeContext,
  bounds: { start: string; end: string },
  site: string | null,
): Promise<AttendanceMetricsResponse['pairing']> {
  let base = {
    text: `SELECT EXISTS (
                    SELECT 1 FROM punch_pair pp
                     WHERE (pp.in_event_id = pe.id OR pp.out_event_id = pe.id)
                       AND pp.legal_entity_id = pe.legal_entity_id
                  ) AS paired
             FROM punch_event pe
             JOIN device d ON d.serial = pe.device_serial
            WHERE pe.punched_at >= $1::timestamptz AND pe.punched_at < $2::timestamptz
              AND pe.cleaning_state = 'kept' AND pe.resolution_status = 'resolved'
              AND ($3::text IS NULL OR d.site_id = $3)`,
    values: [bounds.start, bounds.end, site] as unknown[],
  }
  base = scopedByLegalEntity(base, ctx, 'pe.legal_entity_id')
  const { rows } = await tx.query<{ paired: boolean }>(base.text, base.values)

  const punches = rows.length
  const paired = rows.filter((row) => row.paired).length
  const { paired_rate, target_rate, meets_target } = pairedRateOf(paired, punches)

  return { punches, paired_punches: paired, unpaired_punches: punches - paired, paired_rate, target_rate, meets_target }
}

type ImportBatchRawRow = { id: string; status: ImportStatus; inserted_count: number; imported_at: Date }

/**
 * The rolling window, on `imported_at`. A batch's duration is `MAX(cleaning_action.at) −
 * imported_at`, 0 with no action (`import_batch` carries no completion instant, PD-333's
 * recorded debt); percentiles by nearest rank over the batches' whole seconds.
 */
async function importsMetrics(
  tx: Tx,
  ctx: ScopeContext,
  windowStart: Date,
  windowEnd: Date,
): Promise<AttendanceMetricsResponse['imports']> {
  let base = {
    text: `SELECT id, status, inserted_count, imported_at FROM import_batch
            WHERE imported_at >= $1::timestamptz AND imported_at <= $2::timestamptz`,
    values: [windowStart.toISOString(), windowEnd.toISOString()] as unknown[],
  }
  base = scopedByLegalEntity(base, ctx, 'legal_entity_id')
  const { rows: batches } = await tx.query<ImportBatchRawRow>(base.text, base.values)

  const byStatus = zeroRecord(IMPORT_STATUSES)
  let punchesIngested = 0
  for (const batch of batches) {
    byStatus[batch.status] += 1
    punchesIngested += batch.inserted_count
  }

  // MAX(cleaning_action.at) per batch — over the ALREADY-SCOPED batch ids above, never
  // re-scoped (health.ts's own shape for a follow-up query over a proven id set).
  const maxActionByBatch = new Map<string, Date>()
  const batchIds = batches.map((batch) => batch.id)
  if (batchIds.length > 0) {
    const { rows: actionRows } = await tx.query<{ import_batch_id: string; at: Date }>(
      `SELECT import_batch_id, MAX(at) AS at FROM cleaning_action
        WHERE import_batch_id = ANY($1::text[]) GROUP BY import_batch_id`,
      [batchIds],
    )
    for (const row of actionRows) maxActionByBatch.set(row.import_batch_id, row.at)
  }

  const durations = batches
    .map((batch) => {
      const maxAt = maxActionByBatch.get(batch.id)
      return maxAt ? Math.floor((maxAt.getTime() - batch.imported_at.getTime()) / 1000) : 0
    })
    .toSorted((a, b) => a - b)

  return {
    batches: batches.length,
    by_status: byStatus,
    punches_ingested: punchesIngested,
    duration: {
      p50: { seconds: nearestRank(durations, 0.5) },
      p95: { seconds: nearestRank(durations, 0.95) },
      max: { seconds: durations.length > 0 ? (durations[durations.length - 1] ?? 0) : 0 },
    },
  }
}

type DevicePullRawRow = { device_id: string; status: DevicePullStatus }

/**
 * The rolling window, on `started_at`; `pulls`/`by_status`/`devices_polled` narrow by
 * `?site=` through the already-present `device` join, exactly as the queue/quarantine/pairing
 * sections do. The three silence counters are `health()`'s OWN `totals` (one computation, two
 * callers) — called with `site: undefined` regardless of the caller's own `?site=`, because
 * `health()`'s totals are entity-wide by its own INV-9 rule (narrowing `rows` only) and must
 * stay in step with `open_alerts_by_kind` below, which is ALSO scoped by legal entity only —
 * passing the caller's site through would silently break that equality without either number
 * moving in an obviously wrong direction.
 */
async function devicePullsMetrics(
  tx: Tx,
  ctx: ScopeContext,
  windowStart: Date,
  windowEnd: Date,
  site: string | null,
): Promise<AttendanceMetricsResponse['device_pulls']> {
  let base = {
    text: `SELECT dp.device_id, dp.status
             FROM device_pull dp
             JOIN device d ON d.id = dp.device_id
            WHERE dp.started_at >= $1::timestamptz AND dp.started_at <= $2::timestamptz
              AND ($3::text IS NULL OR d.site_id = $3)`,
    values: [windowStart.toISOString(), windowEnd.toISOString(), site] as unknown[],
  }
  base = scopedByLegalEntity(base, ctx, 'd.legal_entity_id')
  const { rows: pulls } = await tx.query<DevicePullRawRow>(base.text, base.values)

  const byStatus = zeroRecord(DEVICE_PULL_STATUSES)
  const polledDevices = new Set<string>()
  for (const pull of pulls) {
    byStatus[pull.status] += 1
    polledDevices.add(pull.device_id)
  }

  let alertBase = {
    text: `SELECT a.kind FROM device_alert a JOIN device d ON d.id = a.device_id WHERE a.cleared_at IS NULL`,
    values: [] as unknown[],
  }
  alertBase = scopedByLegalEntity(alertBase, ctx, 'd.legal_entity_id')
  const { rows: alerts } = await tx.query<{ kind: DeviceAlertKind }>(alertBase.text, alertBase.values)
  const openAlertsByKind = zeroRecord(DEVICE_ALERT_KINDS)
  for (const alert of alerts) openAlertsByKind[alert.kind] += 1

  const healthResponse = await health(ctx, { site: undefined, breaching_only: false, page: 1, limit: 500 })

  return {
    pulls: pulls.length,
    by_status: byStatus,
    devices_polled: polledDevices.size,
    devices_breaching_silent_hours: healthResponse.totals.breaching,
    devices_never_succeeded: healthResponse.totals.never_succeeded,
    devices_awaiting_credentials: healthResponse.totals.awaiting_credentials,
    open_alerts_by_kind: openAlertsByKind,
  }
}

export async function metrics(ctx: ScopeContext, query: AttendanceMetricsQuery): Promise<AttendanceMetricsResponse> {
  const generatedAt = new Date()
  const period = query.period ?? currentPeriod(generatedAt)
  const site = query.site ?? null
  const windowStart = new Date(generatedAt.getTime() - 24 * 3_600_000)
  const bounds = periodAmmanBounds(period)

  return inTransaction(async (tx) => {
    const queue = await queueMetrics(tx, ctx, period, site, generatedAt)
    const quarantine = await quarantineMetrics(tx, ctx, bounds, site)
    const pairing = await pairingMetrics(tx, ctx, bounds, site)
    const imports = await importsMetrics(tx, ctx, windowStart, generatedAt)
    const devicePulls = await devicePullsMetrics(tx, ctx, windowStart, generatedAt, site)

    return {
      period,
      window_start: windowStart.toISOString(),
      window_end: generatedAt.toISOString(),
      generated_at: generatedAt.toISOString(),
      trace_id: ulid(),
      queue,
      quarantine,
      pairing,
      imports,
      device_pulls: devicePulls,
    }
  })
}
