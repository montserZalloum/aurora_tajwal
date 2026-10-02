import {
  DEVICE_ALERT_KINDS,
  DEVICE_PULL_STATUSES,
  IMPORT_STATUSES,
  PAIRED_RATE_TARGET,
  QUEUE_KINDS,
  type AttendanceMetricsResponse,
  type DeviceHealthResponse,
  type DevicePullRow,
  type ErrorEnvelope,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedSiteGeoFixture } from '../../fixtures/p1/index.js'
import {
  ensureDeviceFixture,
  seedCleaningActionFixture,
  seedImportBatchFixture,
  seedPunchEventsFixture,
  seedPunchPairFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T31 — `GET /api/metrics/attendance?period=&site=` (§2.16, PRD §7.7; `device.ts:780-933`
 * — `attendanceMetricsQuerySchema`, `QueueAgeBuckets`, `QueueKindMetricRow`,
 * `AttendanceMetricsResponse` are the contract, PD-159). The orchestrator's falsifier, written
 * FIRST (PD-179; PD-217 deferred the route to T31 «each owing its falsifying spec first»).
 *
 * ## Where the red comes from
 *
 * No `metrics` controller exists: `attendance-device.module.ts` registers `TravelMatrixController`
 * and `DevicesController` only, and `PgDeviceService.metrics()` throws `owedBy(…, 'P3-T31')`
 * (`device.service.ts`). Every request below answers Nest's router-miss 404 in the real envelope
 * today (`Cannot GET /api/metrics/attendance`); every assertion states the FUTURE 200/403/422.
 *
 * ## What this file is really guarding (PD-333, every window and predicate)
 *
 *   1. **The response states its own windows.** `period` scopes the queue, quarantine and
 *      pairing figures; `[window_start, window_end]` is the rolling 24 h ending at
 *      `generated_at` and scopes ONLY imports and device pulls. A dashboard that mixed the two
 *      would mislabel one of them (`device.ts:838-847`).
 *   2. **The queue.** A row per kind with at least one UNRESOLVED item in the period, in
 *      `QUEUE_KINDS` order; `total_row_count` is KINDS, `totals.open_items` is ITEMS
 *      (`device.ts:854-859` — «wrong by two orders of magnitude»). The period predicate is
 *      `COALESCE(period, to_char(detected_at AT TIME ZONE 'Asia/Amman', 'YYYY-MM'))`, and the
 *      fixture exercises BOTH halves: one item carries `period: null` and an in-period
 *      `detected_at`; one carries an explicit period and a `detected_at` from another year.
 *      `overdue` = unresolved with `due_at < generated_at`; `blocking_close` = `open AND
 *      blocks_close`; `ages` over OPEN items in whole hours since `detected_at` and they sum to
 *      `open`; `oldest_age` over open, null when none.
 *   3. **Quarantine** by `punched_at` inside the period's Asia/Amman bounds — a July punch is
 *      absent from August; `distinct_unknown_badges` counts badges, not punches («forty punches
 *      from one badge is one problem»); `oldest_first_seen_at` = MIN(`created_at`).
 *   4. **Pairing**: kept punches in the period; paired = named by a `punch_pair`'s
 *      `in_event_id`/`out_event_id` (`punches.service.ts:207-217`'s own predicate, PD-319);
 *      `paired_rate` a FOUR-place string TRUNCATED toward zero — `6/7 = 0.857142…` pins
 *      `'0.8571'` and never `'0.8572'` — compared to `PAIRED_RATE_TARGET` as decimals; zero
 *      punches is `'0.0000'` / `meets_target false`.
 *   5. **Imports** in the rolling window: `by_status` carries all seven `IMPORT_STATUSES`;
 *      `punches_ingested` = Σ `inserted_count`; a batch's duration is `MAX(cleaning_action.at)
 *      − imported_at`, 0 with no action (`import_batch` carries NO completion instant —
 *      PD-333 records the debt); percentiles by NEAREST RANK over the batches' integer seconds:
 *      `p = sorted[ceil(q × n) − 1]`, so over `[0, 30, 90]` `p50 = sorted[1] = 30`,
 *      `p95 = sorted[2] = 90`, `max = 90`.
 *   6. **Device pulls** in the rolling window (`started_at`); the three silence counters are
 *      `GET /devices/health`'s OWN totals at the same moment — this file asserts EQUALITY
 *      between the two responses rather than a hand-derived number, because the contract says
 *      the metric and T-12 «cannot tell different stories about one device»
 *      (`device.ts:915-920`).
 *   7. **The guard** is the NEW code `attendance.metrics.read` (PD-328; `matrix.ts`), proved by
 *      a refusal from `attendance.device_health.read` alone.
 *   8. **Tenancy** (PD-223's rule for an aggregate): a session in a SECOND legal entity gets
 *      every count at zero — never a 404, never a foreign number.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `periodString` refuses `2026-13`, `strictObject` refuses `page`.
 *   · Age buckets `[0,24) [24,48) [48,72) [72,∞)` — `device.ts:812-822` («the SLA's
 *     boundaries»). `PAIRED_RATE_TARGET = '0.9900'` — `device.ts:799`.
 *   · `period` null → the current Asia/Amman period — `device.ts:803`.
 *   · Instants are ISO-8601 with an offset (`instantString`, `enums.ts:485-490`; PD-321 §2).
 *
 * ## Why the queue world is anchored on NOW, not on August
 *
 * The age buckets are measured from `generated_at`, so the queue items must be detected at
 * `now − 1 h`, `now − 30 h`, `now − 80 h` — which puts them in the CURRENT period, not in
 * `2026-08`. The queue `it()`s therefore ask for the period the 1-hour-old item falls in (the
 * `period: null` item's own derived period) and pin `body.period` to it; the August literals
 * are used where the fixture's own column is the clock (`punched_at`).
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so every `it()` builds its own world and no session is minted in
 * `beforeAll`.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/
const HOUR = 3_600_000

/** `yyyy-MM` of an instant in Asia/Amman — the business-date rule (CONVENTIONS §3). */
const AMMAN_MONTH = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit' })
function ammanPeriodOf(at: Date): string {
  const parts = AMMAN_MONTH.formatToParts(at)
  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  return `${year}-${month}`
}

function isoAgo(ms: number, from = Date.now()): string {
  return new Date(from - ms).toISOString()
}

const AUGUST = '2026-08'
/** Asia/Amman is UTC+3 with no DST since October 2022 — a literal offset, never a tz lookup. */
function amman(date: string, time: string): string {
  return `${date}T${time}:00+03:00`
}

type Body = AttendanceMetricsResponse

const ZERO_AGES = { under_24h: 0, from_24h_to_48h: 0, from_48h_to_72h: 0, over_72h: 0 }

function zeroRecord<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>
}

/* ------------------------------------------------------------------------ worlds */

type QueueWorld = { period: string; siteA: string; siteB: string; now: number }

/**
 * Kind K1 (`over_16h_person_day`): three OPEN items at now − 1 h (site A, overdue, period
 * null → derived), now − 30 h (site A, overdue, blocks_close, explicit period), now − 80 h
 * (site B, not overdue, explicit period, but `detected_at` far in the past would ALSO work —
 * the 80 h item keeps its real instant because `oldest_age` reads it); one DEFERRED and one
 * ESCALATED (both due in the future, so never overdue); a fourth open item whose explicit
 * `period` is the current one while its `detected_at` is 2025 (the «period column wins» half
 * of the COALESCE) — site B. K2 (`unpaired_punch`) open in `2026-07` (absent). K3
 * (`orphan_out`) RESOLVED only (no row).
 *
 * Expected for `?period=<current>`: rows [K1]; open 4, deferred 1, escalated 1, overdue 2,
 * blocking_close 1, ages {under_24h 1, 24-48 1, 48-72 0, over_72h 2} (the 2025 item is > 72 h),
 * oldest_age = now − the 2025 instant. For `?site=<A>`: open 2, ages {1,1,0,0}, overdue 2,
 * blocking_close 1, oldest ≈ 30 h.
 */
const OLD_DETECTED_AT = '2025-03-01T09:00:00+03:00'

/**
 * `reviewC` (the strengthening after review C): the DEFERRED item is 200 h old with a PAST
 * `due_at` (overdue counts every UNRESOLVED item — PD-333; and `oldest_age` must ignore it
 * because it is over OPEN items only); the ESCALATED item carries `blocks_close true` (only
 * OPEN items count toward `blocking_close`); and a second kind (`unpaired_punch`, open) sits
 * in the SAME period so the rows' `QUEUE_KINDS` order is a real comparison of two rows.
 */
async function seedQueueWorld(options: { reviewC?: boolean } = {}): Promise<QueueWorld> {
  const reviewC = options.reviewC ?? false
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: 'T31EQB', clientId: org.clientId, nameAr: 'موقع المقاييس ب' })
  const now = Date.now()
  const period = ammanPeriodOf(new Date(now - HOUR))
  const k1 = 'over_16h_person_day' as const

  // open, 1 h, site A, overdue, period DERIVED from detected_at (the COALESCE's second half)
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P1', entry_date: '2026-08-11' },
    siteId: org.siteId,
    period: null,
    detectedAt: isoAgo(HOUR, now),
    dueAt: isoAgo(600_000, now),
  })
  // open, 30 h, site A, overdue, blocks_close, explicit period
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P2', entry_date: '2026-08-12' },
    siteId: org.siteId,
    period,
    detectedAt: isoAgo(30 * HOUR, now),
    dueAt: isoAgo(HOUR, now),
    blocksClose: true,
  })
  // open, 80 h, site B, NOT overdue
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P3', entry_date: '2026-08-13' },
    siteId: siteB.id,
    period,
    detectedAt: isoAgo(80 * HOUR, now),
    dueAt: new Date(now + HOUR).toISOString(),
  })
  // open, explicit CURRENT period, detected in 2025 (the COALESCE's first half wins), site B
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P4', entry_date: '2025-03-01' },
    siteId: siteB.id,
    period,
    detectedAt: OLD_DETECTED_AT,
    dueAt: new Date(now + HOUR).toISOString(),
  })
  // deferred and escalated — unresolved, due in the future
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P5', entry_date: '2026-08-14' },
    siteId: org.siteId,
    period,
    status: 'deferred',
    detectedAt: isoAgo(reviewC ? 200 * HOUR : 5 * HOUR, now),
    dueAt: reviewC ? isoAgo(HOUR, now) : new Date(now + 2 * HOUR).toISOString(),
  })
  await seedReviewQueueItemFixture({
    kind: k1,
    subjectRef: { person_id: 'T31E-P6', entry_date: '2026-08-15' },
    siteId: org.siteId,
    period,
    status: 'escalated',
    detectedAt: isoAgo(6 * HOUR, now),
    dueAt: new Date(now + 2 * HOUR).toISOString(),
    blocksClose: reviewC,
  })
  if (reviewC) {
    // A SECOND kind in the same period — `unpaired_punch` precedes `over_16h_person_day` in
    // QUEUE_KINDS (enums.ts:198-203), so the rows' order is falsifiable.
    await seedReviewQueueItemFixture({
      kind: 'unpaired_punch',
      subjectRef: { punch_event_id: 'T31E-PUNCH-NOW' },
      siteId: org.siteId,
      period,
      detectedAt: isoAgo(2 * HOUR, now),
    })
  }
  // K2: open, but in ANOTHER period
  await seedReviewQueueItemFixture({
    kind: 'unpaired_punch',
    subjectRef: { punch_event_id: 'T31E-PUNCH-JULY' },
    siteId: org.siteId,
    period: '2026-07',
    detectedAt: isoAgo(2 * HOUR, now),
  })
  // K3: resolved only — no row
  await seedReviewQueueItemFixture({
    kind: 'orphan_out',
    subjectRef: { punch_event_id: 'T31E-PUNCH-RESOLVED' },
    siteId: org.siteId,
    period,
    status: 'resolved',
    detectedAt: isoAgo(3 * HOUR, now),
    resolutionKind: 'discarded',
  })
  return { period, siteA: org.siteId, siteB: siteB.id, now }
}

/**
 * August punches on one device: the quarantine world — badges Q1 (3 punches) and Q2 (1) both
 * `quarantined`, badge F1 `foreign_candidate`, one JULY quarantined punch on Q1 (excluded), and
 * two RESOLVED kept punches that must not be counted as quarantine at all.
 */
async function seedQuarantineWorld(): Promise<{ batchId: string; oldestCreatedAt: string }> {
  const device = await ensureDeviceFixture('T31E-DEV-Q')
  const batch = await seedImportBatchFixture({ deviceId: device.id })
  const rows = [
    { badge: 'T31E-Q1', at: amman('2026-08-03', '07:00'), status: 'quarantined' as const },
    { badge: 'T31E-Q1', at: amman('2026-08-03', '15:00'), status: 'quarantined' as const },
    { badge: 'T31E-Q1', at: amman('2026-08-20', '07:00'), status: 'quarantined' as const },
    { badge: 'T31E-Q2', at: amman('2026-08-10', '07:00'), status: 'quarantined' as const },
    { badge: 'T31E-F1', at: amman('2026-08-11', '07:00'), status: 'foreign_candidate' as const },
    { badge: 'T31E-Q1', at: amman('2026-07-30', '07:00'), status: 'quarantined' as const },
    { badge: 'T31E-R1', at: amman('2026-08-05', '07:00'), status: 'resolved' as const },
    { badge: 'T31E-R1', at: amman('2026-08-05', '15:00'), status: 'resolved' as const },
  ]
  await seedPunchEventsFixture(
    batch.id,
    rows.map((row, index) => ({
      deviceSerial: 'T31E-DEV-Q',
      rawBadge: row.badge,
      punchedAt: row.at,
      punchState: index % 2 === 0 ? ('check_in' as const) : ('check_out' as const),
      resolutionStatus: row.status,
      resolutionReason: row.status === 'resolved' ? ('matched_identifier' as const) : row.status === 'quarantined' ? ('unknown_badge' as const) : null,
    })),
  )
  const { rows: oldest } = await ownerPool().query<{ oldest: Date }>(
    `SELECT MIN(created_at) AS oldest FROM punch_event
      WHERE import_batch_id = $1 AND resolution_status = 'quarantined'
        AND punched_at >= $2::timestamptz AND punched_at < $3::timestamptz`,
    [batch.id, amman('2026-08-01', '00:00'), amman('2026-09-01', '00:00')],
  )
  const oldestCreatedAt = oldest[0]?.oldest?.toISOString()
  if (!oldestCreatedAt) throw new Error('seedQuarantineWorld: no quarantined punch read back')
  return { batchId: batch.id, oldestCreatedAt }
}

/**
 * The pairing world: seven RESOLVED kept punches in August on badge K — three pairs (six
 * punches) and one unpaired in — plus one `discarded_noise` punch that no count sees, and one
 * quarantined and one foreign-candidate kept punch that the PAIRING counts never see either
 * (PD-333: the universe is the resolved kept punches; the unresolved ones are the quarantine
 * section's). 6 / 7 = 0.857142… → `'0.8571'` truncated.
 */
async function seedPairingWorld(): Promise<void> {
  const device = await ensureDeviceFixture('T31E-DEV-P')
  const batch = await seedImportBatchFixture({ deviceId: device.id })
  const clocks: [string, string][] = [
    ['2026-08-02', '07:00'], ['2026-08-02', '15:00'],
    ['2026-08-03', '07:00'], ['2026-08-03', '15:00'],
    ['2026-08-04', '07:00'], ['2026-08-04', '15:00'],
    ['2026-08-05', '07:00'], // the unpaired in
  ]
  const seeded = await seedPunchEventsFixture(batch.id, [
    ...clocks.map(([date, time], index) => ({
      deviceSerial: 'T31E-DEV-P',
      rawBadge: 'T31E-K',
      punchedAt: amman(date, time),
      punchState: index % 2 === 0 ? ('check_in' as const) : ('check_out' as const),
      resolutionStatus: 'resolved' as const,
      resolutionReason: 'matched_identifier' as const,
    })),
    {
      deviceSerial: 'T31E-DEV-P',
      rawBadge: 'T31E-K',
      punchedAt: amman('2026-08-05', '07:01'),
      punchState: 'check_in' as const,
      resolutionStatus: 'resolved' as const,
      resolutionReason: 'matched_identifier' as const,
      cleaningState: 'discarded_noise' as const,
    },
    // PD-333 (amended after the fork author's note): the pairing universe is the RESOLVED kept
    // punches. A quarantined or foreign-candidate punch is `kept` too, but it names no person
    // and can never be paired — counting it would read every unknown badge as a pairing
    // failure, and it already has its own section (`quarantine`). Two such punches on the day
    // the unpaired one sits on: neither reaches `punches`, so 7 stays 7 and 6/7 stays 0.8571.
    {
      deviceSerial: 'T31E-DEV-P',
      rawBadge: 'T31E-UNKNOWN',
      punchedAt: amman('2026-08-05', '07:02'),
      punchState: 'check_in' as const,
      resolutionStatus: 'quarantined' as const,
      resolutionReason: 'unknown_badge' as const,
    },
    {
      deviceSerial: 'T31E-DEV-P',
      rawBadge: 'T31E-FOREIGN',
      punchedAt: amman('2026-08-05', '07:03'),
      punchState: 'check_in' as const,
      resolutionStatus: 'foreign_candidate' as const,
      resolutionReason: null,
    },
  ])
  const events = seeded.events
  for (let pair = 0; pair < 3; pair += 1) {
    const inEvent = events[pair * 2]
    const outEvent = events[pair * 2 + 1]
    if (!inEvent || !outEvent) throw new Error('seedPairingWorld: fewer events than expected')
    await seedPunchPairFixture({
      inEventId: inEvent.id,
      inEventPunchedAt: inEvent.punchedAt,
      outEventId: outEvent.id,
      outEventPunchedAt: outEvent.punchedAt,
      inAt: inEvent.punchedAt,
      outAt: outEvent.punchedAt,
      entryDate: clocks[pair * 2]?.[0] ?? '2026-08-02',
      importBatchId: batch.id,
    })
  }
}

/** 100 kept punches, all paired (50 pairs) — `'1.0000'`, `meets_target true`. */
async function seedAllPairedWorld(): Promise<void> {
  const device = await ensureDeviceFixture('T31E-DEV-A')
  const batch = await seedImportBatchFixture({ deviceId: device.id })
  const rows = []
  for (let day = 0; day < 50; day += 1) {
    const date = `2026-08-${String((day % 28) + 1).padStart(2, '0')}`
    const badge = `T31E-A${Math.floor(day / 28)}`
    rows.push(
      { deviceSerial: 'T31E-DEV-A', rawBadge: badge, punchedAt: amman(date, '07:00'), punchState: 'check_in' as const, resolutionStatus: 'resolved' as const, resolutionReason: 'matched_identifier' as const },
      { deviceSerial: 'T31E-DEV-A', rawBadge: badge, punchedAt: amman(date, '15:00'), punchState: 'check_out' as const, resolutionStatus: 'resolved' as const, resolutionReason: 'matched_identifier' as const },
    )
  }
  const seeded = await seedPunchEventsFixture(batch.id, rows)
  expect(seeded.events, '100 distinct natural keys').toHaveLength(100)
  for (let pair = 0; pair < 50; pair += 1) {
    const inEvent = seeded.events[pair * 2]
    const outEvent = seeded.events[pair * 2 + 1]
    if (!inEvent || !outEvent) throw new Error('seedAllPairedWorld: fewer events than expected')
    await seedPunchPairFixture({
      inEventId: inEvent.id,
      inEventPunchedAt: inEvent.punchedAt,
      outEventId: outEvent.id,
      outEventPunchedAt: outEvent.punchedAt,
      inAt: inEvent.punchedAt,
      outAt: outEvent.punchedAt,
      entryDate: inEvent.punchedAt.slice(0, 10),
      importBatchId: batch.id,
    })
  }
}

/**
 * Three batches inside the rolling window — `completed` (100 inserted, action at +30 s),
 * `completed_with_warnings` (20, action at +90 s), `failed` (0, no action → duration 0) — and a
 * fourth `completed` batch 25 h old with 999 inserted (excluded). `imported_at` and
 * `cleaning_action.at` are SUBJECT columns the fixtures default to `now()`, so they are pinned
 * by `UPDATE` after the insert.
 */
async function seedImportsWorld(now: number): Promise<void> {
  const device = await ensureDeviceFixture('T31E-DEV-I')
  const specs = [
    { status: 'completed' as const, inserted: 100, agoMs: 1 * HOUR, actionAfterS: 30 },
    { status: 'completed_with_warnings' as const, inserted: 20, agoMs: 2 * HOUR, actionAfterS: 90 },
    { status: 'failed' as const, inserted: 0, agoMs: 3 * HOUR, actionAfterS: null },
    { status: 'completed' as const, inserted: 999, agoMs: 25 * HOUR, actionAfterS: 10 },
  ]
  for (const spec of specs) {
    const batch = await seedImportBatchFixture({ deviceId: device.id, status: spec.status, insertedCount: spec.inserted })
    const importedAt = new Date(now - spec.agoMs).toISOString()
    await ownerPool().query('UPDATE import_batch SET imported_at = $2::timestamptz WHERE id = $1', [batch.id, importedAt])
    if (spec.actionAfterS !== null) {
      // TWO actions, the EARLIER one first, so an implementation reading MIN(at) or the first
      // row instead of MAX(at) answers a different duration.
      const earlier = await seedCleaningActionFixture({ importBatchId: batch.id, rule: 'orphan', action: 'queued' })
      await ownerPool().query('UPDATE cleaning_action SET at = $2::timestamptz WHERE id = $1', [
        earlier.id,
        new Date(now - spec.agoMs + 5_000).toISOString(),
      ])
      const latest = await seedCleaningActionFixture({ importBatchId: batch.id, rule: 'same_state_duplicate', action: 'collapsed', runNo: 2 })
      await ownerPool().query('UPDATE cleaning_action SET at = $2::timestamptz WHERE id = $1', [
        latest.id,
        new Date(now - spec.agoMs + spec.actionAfterS * 1000).toISOString(),
      ])
    }
  }
}

/**
 * Device pulls: D1 (polled) with a `succeeded` pull 2 h ago and a `failed` pull 1 h ago (raw
 * rows — `pull()` cannot write either this phase, PD-277); D2 (polled) pulled through the
 * LANDED `POST /devices/{id}/pull`, which writes the `skipped_no_credentials` row AND raises
 * the one `no_credentials` alert (PD-220); D3 (polled) with only a 30-h-old failed pull —
 * outside the window, but still a device `health` counts.
 */
async function seedPullsWorld(
  app: TestApp,
  now: number,
  options: { d2AtOtherSite?: boolean } = {},
): Promise<{ d1: string; d2: string; d3: string; siteA: string; siteB: string | null }> {
  const org = await seedOrgFixture()
  // Review C: D2 at a SECOND site, so `?site=` has something to narrow the pull counters by;
  // and a CLEARED `no_credentials` alert on D1, so `open_alerts_by_kind` is falsifiable
  // against a count that ignores `cleared_at`.
  const siteB = options.d2AtOtherSite
    ? (await seedSiteGeoFixture({ code: 'T31EPB', clientId: org.clientId, nameAr: 'موقع السحب ب' })).id
    : null
  const d1 = await ensureDeviceFixture('T31E-DEV-D1', { siteId: org.siteId })
  const d2 = await ensureDeviceFixture('T31E-DEV-D2', { siteId: siteB ?? org.siteId })
  const d3 = await ensureDeviceFixture('T31E-DEV-D3', { siteId: org.siteId })
  if (options.d2AtOtherSite) {
    await ownerPool().query(
      `INSERT INTO device_alert (id, device_id, kind, detail, raised_at, cleared_at)
       VALUES ($1, $2, 'no_credentials', $3::jsonb, $4::timestamptz, $5::timestamptz)`,
      [
        'DALF-T31E-CLEARED',
        d1.id,
        JSON.stringify({ kind: 'no_credentials', device_pull_id: 'T31E-PULL-D1-OK', since: new Date(now - 48 * HOUR).toISOString() }),
        new Date(now - 24 * HOUR).toISOString(),
        new Date(now - 3 * HOUR).toISOString(),
      ],
    )
  }
  const insertPull = async (id: string, deviceId: string, status: 'succeeded' | 'failed', agoMs: number) => {
    const at = new Date(now - agoMs).toISOString()
    await ownerPool().query(
      `INSERT INTO device_pull (id, device_id, started_at, finished_at, status, punch_count, error)
       VALUES ($1, $2, $3::timestamptz, $3::timestamptz, $4, 0, $5)`,
      [id, deviceId, at, status, status === 'failed' ? 'fixture failed' : null],
    )
  }
  await insertPull('T31E-PULL-D1-OK', d1.id, 'succeeded', 2 * HOUR)
  await insertPull('T31E-PULL-D1-KO', d1.id, 'failed', 1 * HOUR)
  await insertPull('T31E-PULL-D3-OLD', d3.id, 'failed', 30 * HOUR)
  const { agent } = await app.asStaff()
  const pulled = await agent.post(`/api/devices/${d2.id}/pull`).send({})
  expect(pulled.status, `the landed pull route: ${pulled.text}`).toBe(201)
  expect((pulled.body as DevicePullRow).status).toBe('skipped_no_credentials')
  return { d1: d1.id, d2: d2.id, d3: d3.id, siteA: org.siteId, siteB }
}

/* ------------------------------------------------ worlds added after review C (P3-T31) */

/**
 * A `punch_pair` in the SECOND legal entity naming entity 1's one UNPAIRED punch as its
 * `in_event_id`. `punch_pair.legal_entity_id` (0300:292) carries no composite FK to the
 * event's entity, so the row is representable — and an unscoped pairing subquery would read
 * the entity-1 punch as paired (T27's blocker pattern, now on `punch_pair`). Returns the pair
 * id so the case can delete it (owner-privileged) before `second.cleanup()`.
 */
async function seedForeignPairOnUnpaired(secondEntityId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string; punched_at: Date }>(
    `SELECT id, punched_at FROM punch_event WHERE raw_badge = 'T31E-K' AND punched_at = $1::timestamptz`,
    [amman('2026-08-05', '07:00')],
  )
  const unpaired = rows[0]
  if (!unpaired) throw new Error('seedForeignPairOnUnpaired: the pairing world has no 05 Aug 07:00 punch')
  const id = 'PPRF-T31E-FOREIGN-PAIR-0001'
  await ownerPool().query(
    // PD-673 R1 (WS-B): `out_at`, `duration_seconds` and `origin` are all NOT NULL now, so the
    // row is a COMPLETE interval — which costs this witness nothing. What it proves is WHICH
    // entity a claim is scoped to, and a scoped subquery cannot tell a closed claim from a
    // half-finished one. The out-clock is the pairing world's own 15:00 check-out
    // (`seedRateWorld` above uses the same two clocks per day), and `duration_seconds` is the
    // CHECK's own expression rather than a typed 28 800, for the reason
    // `seedPunchPairFixture` computes it too (`punch_pair_duration_is_exact`, 0300:343).
    // `'device'` is `state_machine`'s own answer in `segments/origin.ts` — R1's «who vouches».
    `INSERT INTO punch_pair
       (id, legal_entity_id, in_event_id, in_event_punched_at, in_at, out_at, entry_date,
        duration_seconds, pairing_method, origin)
     VALUES ($1, $2, $3, $4, $4, $5::timestamptz, '2026-08-05'::date,
             EXTRACT(EPOCH FROM ($5::timestamptz - $4::timestamptz))::int, 'state_machine', 'device')`,
    [id, secondEntityId, unpaired.id, unpaired.punched_at, amman('2026-08-05', '15:00')],
  )
  return id
}

/**
 * The Amman period boundary: one quarantined punch at `2026-08-31T22:00:00Z` (1 Sep 01:00 in
 * Amman — SEPTEMBER) and one at `2026-07-31T21:30:00Z` (1 Aug 00:30 in Amman — AUGUST). A
 * UTC-bounded read puts both in the wrong month.
 */
async function seedBoundaryWorld(): Promise<void> {
  const device = await ensureDeviceFixture('T31E-DEV-B')
  const batch = await seedImportBatchFixture({ deviceId: device.id })
  await seedPunchEventsFixture(batch.id, [
    { deviceSerial: 'T31E-DEV-B', rawBadge: 'T31E-B1', punchedAt: '2026-08-31T22:00:00Z', punchState: 'check_in' as const, resolutionStatus: 'quarantined' as const, resolutionReason: 'unknown_badge' as const },
    { deviceSerial: 'T31E-DEV-B', rawBadge: 'T31E-B1', punchedAt: '2026-07-31T21:30:00Z', punchState: 'check_out' as const, resolutionStatus: 'quarantined' as const, resolutionReason: 'unknown_badge' as const },
  ])
}

/**
 * The `0.9900` boundary.
 *
 * `'ninety_nine'`: 200 resolved kept punches, 99 closed pairs (198 punches) → 198/200 =
 * `'0.9900'`, `meets_target true` (`>=`). `'ninety_eight'`: 99 punches, 49 closed pairs →
 * 98/99 = 0.989898… → `'0.9898'`, false — one punch short of the target, and TRUNCATION keeps
 * it short (rounding half-up would still say 0.9899, also short; the kill is on `>` vs `>=`).
 *
 * **THE 'ninety_nine' WORLD IS 200 PUNCHES, NOT 100, AND THAT IS A CONSTRAINT NOT A
 * PREFERENCE.** It used to be 100 punches with 49 closed pairs plus ONE OPEN pair naming the
 * 99th punch as its in — 99/100, an ODD number of paired punches, which only an incomplete
 * interval can produce. PD-673 R1 made `punch_pair.out_at` NOT NULL: an IN with no OUT is
 * evidence waiting for a supervisor, not a pair, and `punch_pair.out_event_id` being
 * nullable is no longer reachable through this table. Every pair is two punches, so the
 * paired count is always EVEN and 99/100 is unrepresentable. 198/200 is the nearest
 * even-paired world sitting exactly on the `>=` boundary, and it pins the same comparison
 * with 2 unpaired punches rather than 1.
 */
async function seedRateWorld(variant: 'ninety_nine' | 'ninety_eight'): Promise<void> {
  const serial = variant === 'ninety_nine' ? 'T31E-DEV-R9' : 'T31E-DEV-R8'
  const device = await ensureDeviceFixture(serial)
  const batch = await seedImportBatchFixture({ deviceId: device.id })
  // 200 / 99, not 100 / 50: the boundary is `paired_punches / punches >= target`, and
  // 198/200 is the smallest even-paired world that lands exactly on 0.9900.
  const total = variant === 'ninety_nine' ? 200 : 99
  const rows = []
  for (let index = 0; index < total; index += 1) {
    const day = Math.floor(index / 2)
    const date = `2026-08-${String((day % 28) + 1).padStart(2, '0')}`
    const badge = `${serial}-B${Math.floor(day / 28)}`
    rows.push({
      deviceSerial: serial,
      rawBadge: badge,
      punchedAt: amman(date, index % 2 === 0 ? '07:00' : '15:00'),
      punchState: index % 2 === 0 ? ('check_in' as const) : ('check_out' as const),
      resolutionStatus: 'resolved' as const,
      resolutionReason: 'matched_identifier' as const,
    })
  }
  const pairCount = variant === 'ninety_nine' ? 99 : 49
  const seeded = await seedPunchEventsFixture(batch.id, rows)
  expect(seeded.events, `${total} distinct natural keys`).toHaveLength(total)
  for (let pair = 0; pair < pairCount; pair += 1) {
    const inEvent = seeded.events[pair * 2]
    const outEvent = seeded.events[pair * 2 + 1]
    if (!inEvent || !outEvent) throw new Error('seedRateWorld: fewer events than expected')
    await seedPunchPairFixture({
      inEventId: inEvent.id,
      inEventPunchedAt: inEvent.punchedAt,
      outEventId: outEvent.id,
      outEventPunchedAt: outEvent.punchedAt,
      inAt: inEvent.punchedAt,
      outAt: outEvent.punchedAt,
      entryDate: inEvent.punchedAt.slice(0, 10),
      importBatchId: batch.id,
    })
  }
}

/**
 * Twenty batches inside the window with durations 0, 10, 20, … 190 s (the first has no
 * action → 0). Nearest rank: p50 = the `ceil(0.5 × 20)` = 10th ascending = 90; p95 = the
 * `ceil(0.95 × 20)` = 19th = 180; max = 190 — so `p95` and `max` DIFFER, which the three-batch
 * world cannot show (`ceil(0.95 × 3)` = 3 = max).
 */
async function seedTwentyBatchesWorld(now: number): Promise<void> {
  const device = await ensureDeviceFixture('T31E-DEV-20')
  for (let index = 0; index < 20; index += 1) {
    const batch = await seedImportBatchFixture({ deviceId: device.id, status: 'completed', insertedCount: 1 })
    const importedAt = new Date(now - (index + 1) * 60_000).toISOString()
    await ownerPool().query('UPDATE import_batch SET imported_at = $2::timestamptz WHERE id = $1', [batch.id, importedAt])
    if (index > 0) {
      const action = await seedCleaningActionFixture({ importBatchId: batch.id, rule: 'orphan', action: 'queued' })
      await ownerPool().query('UPDATE cleaning_action SET at = $2::timestamptz WHERE id = $1', [
        action.id,
        new Date(now - (index + 1) * 60_000 + index * 10_000).toISOString(),
      ])
    }
  }
}

/* -------------------------------------------------------------------------- specs */

describe('GET /api/metrics/attendance — P3-T31 (PD-179, PD-217; device.ts:780-933; PD-328, PD-333)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the shape and the two windows', () => {
    it('answers the ten top-level keys, a 24 h rolling window ending at generated_at, every instant ISO with an offset, every Record keyed by its full enum, and zeros on an empty entity', async () => {
      const { agent } = await app.asStaff()
      const before = Date.now()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body

      expect(Object.keys(body).toSorted()).toEqual([
        'device_pulls', 'generated_at', 'imports', 'pairing', 'period', 'quarantine', 'queue', 'trace_id', 'window_end', 'window_start',
      ])
      expect(body.period).toBe(AUGUST)
      for (const instant of [body.window_start, body.window_end, body.generated_at]) {
        expect(instant, 'PD-321 §2 — Date → toISOString(), never ::text').toMatch(INSTANT)
      }
      expect(Date.parse(body.window_end) - Date.parse(body.window_start), 'the rolling 24 h (device.ts:838-847)').toBe(86_400_000)
      expect(Date.parse(body.window_end)).toBe(Date.parse(body.generated_at))
      expect(Date.parse(body.generated_at)).toBeGreaterThanOrEqual(before - 1000)
      expect(typeof body.trace_id).toBe('string')

      expect(body.queue).toEqual({ rows: [], total_row_count: 0, totals: { open_items: 0, overdue_items: 0, blocking_close: 0, ages: ZERO_AGES } })
      expect(body.quarantine).toEqual({ quarantined_punches: 0, distinct_unknown_badges: 0, foreign_candidate_badges: 0, oldest_first_seen_at: null })
      expect(body.pairing).toEqual({
        punches: 0, paired_punches: 0, unpaired_punches: 0, paired_rate: '0.0000', target_rate: PAIRED_RATE_TARGET, meets_target: false,
      })
      expect(body.pairing.paired_rate, 'a four-place decimal STRING, never a float').toMatch(/^\d+\.\d{4}$/)
      expect(body.imports).toEqual({
        batches: 0,
        by_status: zeroRecord(IMPORT_STATUSES),
        punches_ingested: 0,
        duration: { p50: { seconds: 0 }, p95: { seconds: 0 }, max: { seconds: 0 } },
      })
      expect(body.device_pulls).toEqual({
        pulls: 0,
        by_status: zeroRecord(DEVICE_PULL_STATUSES),
        devices_polled: 0,
        devices_breaching_silent_hours: 0,
        devices_never_succeeded: 0,
        devices_awaiting_credentials: 0,
        open_alerts_by_kind: zeroRecord(DEVICE_ALERT_KINDS),
      })
    })

    it('with no ?period= the period is the CURRENT one in Asia/Amman (device.ts:803), never UTC', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/metrics/attendance')
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.period).toBe(ammanPeriodOf(new Date(Date.parse(body.generated_at))))
    })

    it('?period=2026-13 and ?page=1 are 422 ValidationFailed (periodString; strictObject; validation.pipe.ts:33)', async () => {
      const { agent } = await app.asStaff()
      for (const query of ['period=2026-13', 'page=1', 'period=2026-8']) {
        const response = await agent.get(`/api/metrics/attendance?${query}`)
        assertSanity(response, [422])
        expect(response.status, `${query}: ${response.text}`).toBe(422)
        expect((response.body as ErrorEnvelope).code).toBe('ValidationFailed')
      }
    })
  })

  describe('the queue (period-scoped, kinds vs items, both halves of the period predicate)', () => {
    it('one row for the kind with unresolved items in the period: open 4 / deferred 1 / escalated 1, overdue 2, blocking_close 1, ages {1,1,0,2}, oldest_age from the 2025 item; the July kind and the resolved-only kind are absent', async () => {
      const world = await seedQueueWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${world.period}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body

      expect(body.period).toBe(world.period)
      expect(body.queue.total_row_count, 'KINDS present, not items (device.ts:854-859)').toBe(1)
      expect(body.queue.rows).toHaveLength(1)
      const row = body.queue.rows[0]
      expect(row?.kind).toBe('over_16h_person_day')
      expect(row?.open).toBe(4)
      expect(row?.deferred).toBe(1)
      expect(row?.escalated).toBe(1)
      expect(row?.overdue, 'the two open items past due_at; deferred/escalated are due in the future').toBe(2)
      expect(row?.blocking_close, 'open AND blocks_close — the 30 h item only').toBe(1)
      expect(row?.ages).toEqual({ under_24h: 1, from_24h_to_48h: 1, from_48h_to_72h: 0, over_72h: 2 })
      const ageSum = (row?.ages.under_24h ?? 0) + (row?.ages.from_24h_to_48h ?? 0) + (row?.ages.from_48h_to_72h ?? 0) + (row?.ages.over_72h ?? 0)
      expect(ageSum, 'the four buckets sum to open (device.ts:816-818)').toBe(row?.open)
      const expectedOldest = Math.floor((Date.parse(body.generated_at) - Date.parse(OLD_DETECTED_AT)) / 1000)
      expect(row?.oldest_age?.seconds).toBeGreaterThanOrEqual(expectedOldest - 120)
      expect(row?.oldest_age?.seconds).toBeLessThanOrEqual(expectedOldest + 120)
      expect(body.queue.totals).toEqual({
        open_items: 4,
        overdue_items: 2,
        blocking_close: 1,
        ages: { under_24h: 1, from_24h_to_48h: 1, from_48h_to_72h: 0, over_72h: 2 },
      })
      // The kinds come in QUEUE_KINDS order — pinned on the one row by index.
      expect(QUEUE_KINDS.indexOf(row?.kind ?? 'unpaired_punch')).toBe(QUEUE_KINDS.indexOf('over_16h_person_day'))

      // ?site= narrows to site A: the 1 h and 30 h open items, the deferred and the escalated.
      const bySite = await agent.get(`/api/metrics/attendance?period=${world.period}&site=${world.siteA}`)
      expect(bySite.status, bySite.text).toBe(200)
      const siteBody = bySite.body as Body
      const siteRow = siteBody.queue.rows[0]
      expect(siteRow?.open).toBe(2)
      expect(siteRow?.deferred).toBe(1)
      expect(siteRow?.escalated).toBe(1)
      expect(siteRow?.overdue).toBe(2)
      expect(siteRow?.blocking_close).toBe(1)
      expect(siteRow?.ages).toEqual({ under_24h: 1, from_24h_to_48h: 1, from_48h_to_72h: 0, over_72h: 0 })
      expect(siteRow?.oldest_age?.seconds).toBeGreaterThanOrEqual(30 * 3600 - 120)
      expect(siteRow?.oldest_age?.seconds).toBeLessThanOrEqual(30 * 3600 + 120)

      // July: only K2's open item.
      const july = await agent.get('/api/metrics/attendance?period=2026-07')
      expect(july.status, july.text).toBe(200)
      const julyBody = july.body as Body
      expect(julyBody.queue.rows.map((r) => r.kind)).toEqual(['unpaired_punch'])
      expect(julyBody.queue.totals.open_items).toBe(1)
    })
  })

  describe('quarantine and pairing (period-scoped by punched_at)', () => {
    it('August: 4 quarantined punches on 2 badges, 1 foreign-candidate badge, oldest_first_seen_at = MIN(created_at); the July punch and the resolved punches are not quarantine', async () => {
      const world = await seedQuarantineWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.quarantine.quarantined_punches).toBe(4)
      expect(body.quarantine.distinct_unknown_badges, 'badges, not punches').toBe(2)
      expect(body.quarantine.foreign_candidate_badges, 'INV-18: counted apart').toBe(1)
      expect(body.quarantine.oldest_first_seen_at).toMatch(INSTANT)
      expect(Date.parse(body.quarantine.oldest_first_seen_at ?? '')).toBe(Date.parse(world.oldestCreatedAt))

      const july = await agent.get('/api/metrics/attendance?period=2026-07')
      expect(july.status, july.text).toBe(200)
      expect((july.body as Body).quarantine.quarantined_punches).toBe(1)
      expect((july.body as Body).quarantine.distinct_unknown_badges).toBe(1)
      expect((july.body as Body).quarantine.foreign_candidate_badges).toBe(0)
    })

    it('7 resolved kept punches, 6 paired by three pairs, 1 unpaired; a discarded_noise punch and two unresolved (quarantined, foreign-candidate) kept punches uncounted → paired_rate 0.8571 TRUNCATED, meets_target false', async () => {
      await seedPairingWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.pairing).toEqual({
        punches: 7,
        paired_punches: 6,
        unpaired_punches: 1,
        paired_rate: '0.8571',
        target_rate: PAIRED_RATE_TARGET,
        meets_target: false,
      })
      // The July view of the same world is empty — the window is punched_at's.
      const july = await agent.get('/api/metrics/attendance?period=2026-07')
      expect((july.body as Body).pairing.punches).toBe(0)
    })

    it('100 kept punches all paired → 1.0000 and meets_target true; a zero-punch period → 0.0000 and false', async () => {
      await seedAllPairedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.pairing.punches).toBe(100)
      expect(body.pairing.paired_punches).toBe(100)
      expect(body.pairing.unpaired_punches).toBe(0)
      expect(body.pairing.paired_rate).toBe('1.0000')
      expect(body.pairing.meets_target).toBe(true)
      const empty = await agent.get('/api/metrics/attendance?period=2026-06')
      expect((empty.body as Body).pairing.paired_rate).toBe('0.0000')
      expect((empty.body as Body).pairing.meets_target).toBe(false)
    })
  })

  describe('imports and device pulls (the rolling 24 h)', () => {
    it('three batches in the window: by_status over all seven statuses, punches_ingested 120, durations [0,30,90] → p50 30, p95 90, max 90 by nearest rank; the 25 h batch is excluded', async () => {
      const now = Date.now()
      await seedImportsWorld(now)
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.imports.batches).toBe(3)
      expect(body.imports.by_status).toEqual({ ...zeroRecord(IMPORT_STATUSES), completed: 1, completed_with_warnings: 1, failed: 1 })
      expect(body.imports.punches_ingested, 'Σ inserted_count over the window — the 999 outside it never counts').toBe(120)
      expect(body.imports.duration).toEqual({ p50: { seconds: 30 }, p95: { seconds: 90 }, max: { seconds: 90 } })
    })

    it('pulls in the window: 3 across 2 devices with by_status over all four statuses; the silence counters EQUAL GET /devices/health\'s totals; open_alerts_by_kind carries the no_credentials alert the landed pull raised', async () => {
      const now = Date.now()
      await seedPullsWorld(app, now)
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.device_pulls.pulls).toBe(3)
      expect(body.device_pulls.by_status).toEqual({ ...zeroRecord(DEVICE_PULL_STATUSES), succeeded: 1, failed: 1, skipped_no_credentials: 1 })
      expect(body.device_pulls.devices_polled, 'distinct devices with a pull inside the window — D3 is outside').toBe(2)

      const health = await agent.get('/api/devices/health')
      expect(health.status, health.text).toBe(200)
      const healthBody = health.body as DeviceHealthResponse
      expect(body.device_pulls.devices_awaiting_credentials, 'one computation, two callers (device.ts:915-920)').toBe(healthBody.totals.awaiting_credentials)
      expect(body.device_pulls.devices_never_succeeded).toBe(healthBody.totals.never_succeeded)
      expect(body.device_pulls.devices_breaching_silent_hours).toBe(healthBody.totals.breaching)
      // And the health totals themselves are non-trivial for this world: three polled,
      // uncredentialed devices are all awaiting credentials.
      expect(healthBody.totals.awaiting_credentials).toBe(3)
      expect(body.device_pulls.open_alerts_by_kind).toEqual({ ...zeroRecord(DEVICE_ALERT_KINDS), no_credentials: 1 })
      expect(Object.values(body.device_pulls.open_alerts_by_kind).reduce((a, b) => a + b, 0)).toBe(healthBody.totals.open_alerts)
    })
  })

  describe('the guard (PD-328: attendance.metrics.read — the code PD-217 said did not exist)', () => {
    it('device_health.read alone is 403; metrics.read alone is 200', async () => {
      const denied = await app.asStaffWith(['attendance.device_health.read'])
      const refused = await denied.agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(refused.status, `expected 403 — got ${refused.status} (${refused.text})`).toBe(403)
      expect((refused.body as ErrorEnvelope).code).toBe('PermissionDenied')

      const allowed = await app.asStaffWith(['attendance.metrics.read'])
      const ok = await allowed.agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      assertSanity(ok, [200])
      expect(ok.status, ok.text).toBe(200)
    })
  })

  describe('tenancy (PD-223: an aggregate is scope-filtered — zero, never 404, never a foreign number)', () => {
    let second: SecondLegalEntity | undefined

    afterAll(async () => {
      await second?.cleanup()
    })

    it("a second entity's session sees zero queue items, zero punches, zero batches and zero pulls where entity 1 has one of each", async () => {
      const now = Date.now()
      const world = await seedQueueWorld()
      await seedPairingWorld()
      await seedImportsWorld(now)
      await seedPullsWorld(app, now)

      // POSITIVE CONTROL first: entity 1 sees its own world.
      const control = await app.asStaff()
      const own = await control.agent.get(`/api/metrics/attendance?period=${world.period}`)
      assertSanity(own, [200])
      expect(own.status, own.text).toBe(200)
      expect((own.body as Body).queue.totals.open_items).toBe(4)
      // 3 from seedImportsWorld + the pairing world's own batch (imported now) = 4 in the window.
      expect((own.body as Body).imports.batches).toBe(4)
      expect((own.body as Body).device_pulls.pulls).toBe(3)
      const ownAugust = await control.agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect((ownAugust.body as Body).pairing.punches).toBe(7)

      second = await seedSecondLegalEntity()
      const { agent } = await app.asStaffOf(second.id)
      const response = await agent.get(`/api/metrics/attendance?period=${world.period}`)
      expect(response.status, `never 404 and never 403 — got ${response.status} (${response.text})`).toBe(200)
      const body = response.body as Body
      expect(body.queue).toEqual({ rows: [], total_row_count: 0, totals: { open_items: 0, overdue_items: 0, blocking_close: 0, ages: ZERO_AGES } })
      expect(body.imports.batches).toBe(0)
      expect(body.imports.punches_ingested).toBe(0)
      expect(body.device_pulls.pulls).toBe(0)
      expect(body.device_pulls.devices_polled).toBe(0)
      expect(body.device_pulls.open_alerts_by_kind).toEqual(zeroRecord(DEVICE_ALERT_KINDS))
      const august = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect((august.body as Body).pairing.punches).toBe(0)
      expect((august.body as Body).quarantine.quarantined_punches).toBe(0)
    })
  })

  describe('strengthened after review C (P3-T31) — the survivors, killed', () => {
    let second: SecondLegalEntity | undefined
    let foreignPairId: string | undefined

    afterAll(async () => {
      if (foreignPairId) await ownerPool().query('DELETE FROM punch_pair WHERE id = $1', [foreignPairId])
      await second?.cleanup()
    })

    it("a punch_pair in a SECOND entity naming entity 1's unpaired punch does not pair it — the pairing subquery scopes punch_pair on its own legal_entity_id (T27's blocker pattern)", async () => {
      await seedPairingWorld()
      const { agent } = await app.asStaff()
      // POSITIVE CONTROL: the world reads 7 / 6 / 1 before the foreign row exists.
      const before = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(before.status, before.text).toBe(200)
      expect((before.body as Body).pairing).toMatchObject({ punches: 7, paired_punches: 6, unpaired_punches: 1 })

      second = await seedSecondLegalEntity()
      foreignPairId = await seedForeignPairOnUnpaired(second.id)
      const after = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(after.status, after.text).toBe(200)
      expect((after.body as Body).pairing, 'a foreign pair is not this entity\'s pairing').toMatchObject({
        punches: 7,
        paired_punches: 6,
        unpaired_punches: 1,
        paired_rate: '0.8571',
      })
    })

    it('overdue counts every UNRESOLVED item past due_at (a deferred item too), blocking_close only OPEN ones, oldest_age only OPEN ones, and two kinds come in QUEUE_KINDS order', async () => {
      const world = await seedQueueWorld({ reviewC: true })
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${world.period}`)
      assertSanity(response, [200])
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body

      expect(body.queue.total_row_count).toBe(2)
      expect(body.queue.rows.map((row) => row.kind), 'QUEUE_KINDS order: unpaired_punch before over_16h_person_day (enums.ts:198-203)').toEqual([
        'unpaired_punch',
        'over_16h_person_day',
      ])
      const k1 = body.queue.rows[1]
      expect(k1?.open).toBe(4)
      expect(k1?.deferred).toBe(1)
      expect(k1?.escalated).toBe(1)
      expect(k1?.overdue, 'two open past due + the DEFERRED one past due (PD-333: unresolved)').toBe(3)
      expect(k1?.blocking_close, 'the escalated item carries blocks_close and is NOT open').toBe(1)
      expect(k1?.ages).toEqual({ under_24h: 1, from_24h_to_48h: 1, from_48h_to_72h: 0, over_72h: 2 })
      // The deferred item is 200 h old and the 2025 open item is older still — oldest_age is the
      // 2025 OPEN item's, not something in between; pinned by the same ±120 s window.
      const expectedOldest = Math.floor((Date.parse(body.generated_at) - Date.parse(OLD_DETECTED_AT)) / 1000)
      expect(k1?.oldest_age?.seconds).toBeGreaterThanOrEqual(expectedOldest - 120)
      expect(k1?.oldest_age?.seconds).toBeLessThanOrEqual(expectedOldest + 120)
      expect(body.queue.rows[0]).toMatchObject({ kind: 'unpaired_punch', open: 1, overdue: 0, blocking_close: 0 })
      expect(body.queue.totals).toEqual({
        open_items: 5,
        overdue_items: 3,
        blocking_close: 1,
        ages: { under_24h: 2, from_24h_to_48h: 1, from_48h_to_72h: 0, over_72h: 2 },
      })

      // ?site=A: the oldest item at A is the 200 h DEFERRED one — oldest_age must be the oldest
      // OPEN one (30 h), never the deferred.
      const bySite = await agent.get(`/api/metrics/attendance?period=${world.period}&site=${world.siteA}`)
      expect(bySite.status, bySite.text).toBe(200)
      const siteK1 = (bySite.body as Body).queue.rows.find((row) => row.kind === 'over_16h_person_day')
      expect(siteK1?.overdue).toBe(3)
      expect(siteK1?.oldest_age?.seconds).toBeGreaterThanOrEqual(30 * 3600 - 120)
      expect(siteK1?.oldest_age?.seconds, 'oldest OPEN, not the 200 h deferred item').toBeLessThanOrEqual(30 * 3600 + 120)
    })

    it('?site= narrows the pull counters through device.site_id while the silence counters and open_alerts_by_kind stay entity-wide; a CLEARED alert is not open', async () => {
      const now = Date.now()
      const world = await seedPullsWorld(app, now, { d2AtOtherSite: true })
      const { agent } = await app.asStaff()
      const all = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(all.status, all.text).toBe(200)
      const allBody = all.body as Body
      expect(allBody.device_pulls.pulls).toBe(3)
      expect(allBody.device_pulls.devices_polled).toBe(2)
      expect(allBody.device_pulls.open_alerts_by_kind, 'the cleared no_credentials alert on D1 is not open').toEqual({
        ...zeroRecord(DEVICE_ALERT_KINDS),
        no_credentials: 1,
      })

      const bySite = await agent.get(`/api/metrics/attendance?period=${AUGUST}&site=${world.siteA}`)
      expect(bySite.status, bySite.text).toBe(200)
      const siteBody = bySite.body as Body
      expect(siteBody.device_pulls.pulls, "D1's two pulls only — D2 sits at the other site").toBe(2)
      expect(siteBody.device_pulls.devices_polled).toBe(1)
      expect(siteBody.device_pulls.by_status).toEqual({ ...zeroRecord(DEVICE_PULL_STATUSES), succeeded: 1, failed: 1 })
      expect(siteBody.device_pulls.devices_awaiting_credentials, 'entity-wide, in step with T-12').toBe(allBody.device_pulls.devices_awaiting_credentials)
      expect(siteBody.device_pulls.devices_never_succeeded).toBe(allBody.device_pulls.devices_never_succeeded)
      expect(siteBody.device_pulls.devices_breaching_silent_hours).toBe(allBody.device_pulls.devices_breaching_silent_hours)
      expect(siteBody.device_pulls.open_alerts_by_kind).toEqual(allBody.device_pulls.open_alerts_by_kind)
    })

    it('oldest_first_seen_at is over the QUARANTINED punches only — an older foreign-candidate punch does not move it', async () => {
      const world = await seedQuarantineWorld()
      // The foreign-candidate punch now predates every quarantined one (the SUBJECT column).
      await ownerPool().query(`UPDATE punch_event SET created_at = $1::timestamptz WHERE raw_badge = 'T31E-F1'`, [
        new Date(Date.parse(world.oldestCreatedAt) - 24 * HOUR).toISOString(),
      ])
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(response.status, response.text).toBe(200)
      expect(Date.parse((response.body as Body).quarantine.oldest_first_seen_at ?? '')).toBe(Date.parse(world.oldestCreatedAt))
    })

    it('the period bounds are Asia/Amman: 31 Aug 22:00Z is September, 31 Jul 21:30Z is August', async () => {
      await seedBoundaryWorld()
      const { agent } = await app.asStaff()
      const august = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(august.status, august.text).toBe(200)
      expect((august.body as Body).quarantine.quarantined_punches, 'the 1 Aug 00:30 Amman punch only').toBe(1)
      const september = await agent.get('/api/metrics/attendance?period=2026-09')
      expect((september.body as Body).quarantine.quarantined_punches, 'the 1 Sep 01:00 Amman punch').toBe(1)
      const july = await agent.get('/api/metrics/attendance?period=2026-07')
      expect((july.body as Body).quarantine.quarantined_punches).toBe(0)
    })

    it('the 0.9900 boundary: 198 of 200 meets the target; 98 of 99 → 0.9898 does not', async () => {
      await seedRateWorld('ninety_nine')
      const { agent } = await app.asStaff()
      const nine = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(nine.status, nine.text).toBe(200)
      expect((nine.body as Body).pairing).toEqual({
        punches: 200,
        paired_punches: 198,
        unpaired_punches: 2,
        paired_rate: '0.9900',
        target_rate: PAIRED_RATE_TARGET,
        meets_target: true,
      })
    })

    it('98 of 99 → 0.9898 truncated, meets_target false', async () => {
      await seedRateWorld('ninety_eight')
      const { agent } = await app.asStaff()
      const eight = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(eight.status, eight.text).toBe(200)
      expect((eight.body as Body).pairing).toEqual({
        punches: 99,
        paired_punches: 98,
        unpaired_punches: 1,
        paired_rate: '0.9898',
        target_rate: PAIRED_RATE_TARGET,
        meets_target: false,
      })
    })

    it('twenty batches: p50 = the 10th ascending (90), p95 = the 19th (180), max 190 — nearest rank, and p95 ≠ max', async () => {
      const now = Date.now()
      await seedTwentyBatchesWorld(now)
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(response.status, response.text).toBe(200)
      const body = response.body as Body
      expect(body.imports.batches).toBe(20)
      expect(body.imports.punches_ingested).toBe(20)
      expect(body.imports.duration).toEqual({ p50: { seconds: 90 }, p95: { seconds: 180 }, max: { seconds: 190 } })
    })

    it('trace_id is a ulid', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/metrics/attendance?period=${AUGUST}`)
      expect(response.status, response.text).toBe(200)
      expect((response.body as Body).trace_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
    })
  })

  describe('sanity — the read-time nature of the answer (ORCHESTRATION §2.5 A, «reaches the writer»)', () => {
    it('no table stores paired_rate, oldest_age or punches_ingested; PAIRED_RATE_TARGET is the contract\'s 0.9900', async () => {
      const { rows } = await ownerPool().query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name IN ('paired_rate', 'oldest_age', 'punches_ingested', 'open_items')`,
      )
      expect(rows, 'every metric is computed at read time').toEqual([])
      expect(PAIRED_RATE_TARGET).toBe('0.9900')
    })
  })
})
