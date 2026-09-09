import {
  DEFAULT_STALENESS_WARNING_DAYS,
  SYNC_RESULTS,
  type ErrorEnvelope,
  type SyncOutboxReceiptRow,
  type SyncResult,
  type SyncStatusResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ensureSyncDeviceClientFixture,
  seedReferenceSliceFixture,
  seedReviewQueueItemFixture,
  withAttendanceSettings,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T27 — `GET /api/sync/status?device_client_id=&since=&limit=` (T-11's server half; spec
 * §4:471; `sync.ts:648-715` — `syncStatusQuerySchema`, `SyncStatusResponse`,
 * `SyncOutboxReceiptRow` at `:120-150` — are the contract, «take the shape from the Zod
 * schema, never from §4's prose», PD-159). The orchestrator's falsifier, written FIRST
 * (PD-179; PD-302 settled the route on T27; PD-322/PD-327 are the rulings it builds to).
 *
 * ## Where the red comes from
 *
 * `sync.controller.ts` registers `GET reference-data` and `POST outbox` ONLY — its own header:
 * «`GET /sync/status` … remain P3-T27's and stay off this controller until their own
 * falsifiers land». `PgSyncService.status()` throws `owedBy('SyncService.status', 'P3-T27')`
 * (`sync.service.ts:1403-1405`). Every request below answers Nest's router-miss 404 in the
 * real envelope today (`Cannot GET /api/sync/status…`); every assertion states the FUTURE
 * 200/403/404/422.
 *
 * ## What this file is really guarding (PD-327)
 *
 *   1. **The page narrows nothing but `rows`** — `since` and `limit` cap the page;
 *      `total_row_count` and the four `totals` counts are over the device's WHOLE history
 *      (the contract: «INV-9 counts over the whole history, not over the page»; the shape
 *      PD-320 gave `include_retired`). The fixture has six receipts with DISTINCT results
 *      (2/0/3/1) so a total computed over a two-row page cannot agree by accident.
 *   2. **Order** — `received_at DESC, idempotency_key DESC`. Two receipts share ONE instant so
 *      an implementation with no tiebreak, or the ascending one, fails by key.
 *   3. **`open_conflicts` is a count of UNRESOLVED QUEUE ITEMS, not of receipts** — the
 *      device has THREE `conflict_queued` receipts and TWO open items (one `sync_conflict`
 *      resolved); both kinds count (`sync_conflict` AND `stale_reference_disagreement`,
 *      PD-327 — spec.md:417's «any disagreement queues»). A second device's own conflict
 *      item and receipts must not bleed in (the join is through THIS device's receipts).
 *   4. **`latest_reference_slice` is the freshest slice ISSUED TO THIS DEVICE** — a newer
 *      slice issued to another tablet, and a newer one issued to nobody (`issued_to NULL`,
 *      every slice PD-306's route cuts today), are both not this device's. `age_days`/`stale`
 *      come from `sliceStaleness` (`sync-support.ts:127-137`: `stale ⇔ age_days > window`,
 *      strictly); the window is read from `legal_entity.sync_staleness_window_days` per
 *      request (PD-181/PD-306) — pinned to a NON-DEFAULT 10 via `withAttendanceSettings`
 *      so a hard-coded 7 fails, and device Z's 9-day slice is stale only under a window
 *      below 9 (second probe at window 7).
 *   5. **The device is a BY-ID read** — unknown or foreign → 404 in the envelope with the
 *      repository's own «does not exist» text (PD-305's shape, `loadDevice`), never an empty
 *      200 (a tablet nobody enrolled must not read as a tablet that has never synced).
 *   6. **Query-string coercion is the route owner's precondition** (PD-294, PD-300): `limit`
 *      is `z.int()` at `sync.ts:663` and a URL carries only `'2'`. Garbage must still 422.
 *   7. **Instants on the wire** (PD-321 §2): every instant matches `instantString`'s own
 *      regex — never `timestamptz::text`, which `RECEIPT_COLUMNS` (`sync.service.ts:152-163`)
 *      still renders for the replay's own use and which this read may NOT reuse.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `limit` is `z.int().min(1).max(500)` (`sync.ts:663`); `device_client_id` is required
 *     (`deviceClientId`, `sync.ts:65`).
 *   · `404` — `loadDevice` (`sync.service.ts:105-131`) throws `NotFoundException('sync_device_
 *     client … does not exist')` for a scoped miss; `error-envelope.filter.ts:53` carries the
 *     class name as `code`.
 *   · Guard `attendance.sync_status.read` alone — T-11's code (`screens.ts:111`,
 *     `matrix.ts:1337`); PD-187 (existing codes only); PD-322.
 *   · `totals` keys = `SYNC_RESULTS` + `open_conflicts` (`sync.ts:679-691`);
 *     `warning_at_days` = `DEFAULT_STALENESS_WARNING_DAYS` (5, PD-306); `last_synced_at` null
 *     for a never-synced tablet (`sync.ts:692-695`); `latest_reference_slice` null with none
 *     (`sync.ts:696-712`).
 *   · Receipt CHECKs the fixture honours: `0305:188-206` (`applied_has_time`,
 *     `conflict_has_item`, `rejected_has_reason`, `conflict_applied_nothing`,
 *     `target_matches_kind`).
 *
 * ## Boundary (PD-152)
 *
 * `sync-replay-idempotent`, `sync-conflict-never-lww`, `offline-week` own the outbox;
 * `reference-slice` owns the slice cut. This file owns the STATUS read and nothing else — the
 * receipts are its SUBJECT and are written by hand (the route reads them; it does not make
 * them).
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so `seedWorld()` runs inside every test that reads rows, and no
 * session is minted in `beforeAll`.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

/** `instantString`'s own regex (`enums.ts:485-490`) — the PD-321 §2 pin. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/

const RECEIPT_KEYS = [
  'applied_at',
  'attendance_record_id',
  'captured_at',
  'command_kind',
  'conflict_queue_item_id',
  'daily_sheet_id',
  'device_client_id',
  'idempotency_key',
  'received_at',
  'reference_slice_id',
  'rejection_reason',
  'result',
] as const

const RESPONSE_KEYS = [
  'device_client_id',
  'last_synced_at',
  'latest_reference_slice',
  'rows',
  'server_time',
  'staleness_window_days',
  'total_row_count',
  'totals',
  'warning_at_days',
] as const

const SLICE_KEYS = [
  'age',
  'age_days',
  'covers_from',
  'covers_to',
  'generated_at',
  'reference_slice_id',
  'roster_version_hash',
  'stale',
] as const

const ZERO_TOTALS: Record<SyncResult, number> & { open_conflicts: number } = {
  applied: 0,
  duplicate: 0,
  conflict_queued: 0,
  rejected: 0,
  open_conflicts: 0,
}

/** The window the fixture pins — NOT the column default 7 (`0305:88`), so a constant fails. */
const WINDOW_DAYS = 10

type Seeded = {
  key: string
  result: SyncResult
  kind: 'manual_entry' | 'adjustment' | 'sheet_sign'
  receivedAt: string
  /** Set on `conflict_queued` rows only. */
  itemId?: string
}

/**
 * Device X's six receipts. Received instants are fixed literals; K3 and K4 SHARE one instant
 * so the `idempotency_key DESC` tiebreak is exercised (K4 before K3). Expected order, by hand:
 * K6 (10:00) · K5 (09:30) · K4 (09:00) · K3 (09:00) · K2 (08:30) · K1 (08:00).
 */
const RECEIVED = {
  K1: '2026-08-20T08:00:00+03:00',
  K2: '2026-08-20T08:30:00+03:00',
  K3: '2026-08-20T09:00:00+03:00',
  K4: '2026-08-20T09:00:00+03:00',
  K5: '2026-08-20T09:30:00+03:00',
  K6: '2026-08-20T10:00:00+03:00',
} as const
const KEY = {
  K1: 'p3-sync-status-x-k1-applied-manual',
  K2: 'p3-sync-status-x-k2-conflict-open',
  K3: 'p3-sync-status-x-k3-conflict-stale-open',
  K4: 'p3-sync-status-x-k4-rejected',
  K5: 'p3-sync-status-x-k5-conflict-resolved',
  K6: 'p3-sync-status-x-k6-applied-adjustment',
} as const
const EXPECTED_ORDER = [KEY.K6, KEY.K5, KEY.K4, KEY.K3, KEY.K2, KEY.K1] as const
/** Strictly between K4/K3 (09:00) and K5 (09:30): keeps K5, K6 only. */
const SINCE_BETWEEN = '2026-08-20T09:15:00+03:00'
const CAPTURED_AT = '2026-08-19T18:00:00+03:00'

type World = {
  x: string
  y: string
  z: string
  empty: string
  siteId: string
  /** X's latest slice (S2) and its `generated_at` as seeded. */
  s2: { id: string; generatedAt: string }
  /** Z's only slice, ~9 days old. */
  sZ: { id: string; generatedAt: string }
}

async function insertReceipt(deviceId: string, row: Seeded): Promise<void> {
  await ownerPool().query(
    `INSERT INTO sync_outbox_receipt
       (idempotency_key, device_client_id, command_kind, received_at, applied_at, result,
        conflict_queue_item_id, attendance_record_id, daily_sheet_id, captured_at,
        reference_slice_id, rejection_reason)
     VALUES ($1, $2, $3, $4::timestamptz,
             CASE WHEN $5 = 'applied' THEN $4::timestamptz ELSE NULL END,
             $5, $6, NULL, NULL, $7::timestamptz, NULL,
             CASE WHEN $5 = 'rejected' THEN 'fixture: refused by shape' ELSE NULL END)`,
    [row.key, deviceId, row.kind, row.receivedAt, row.result, row.itemId ?? null, CAPTURED_AT],
  )
}

function isoDaysAgo(days: number, extraHours = 1): string {
  return new Date(Date.now() - days * 86_400_000 - extraHours * 3_600_000).toISOString()
}

async function seedWorld(): Promise<World> {
  const x = await ensureSyncDeviceClientFixture({ label: 'X' })
  const y = await ensureSyncDeviceClientFixture({ siteId: x.siteId, label: 'Y' })
  const z = await ensureSyncDeviceClientFixture({ siteId: x.siteId, label: 'Z' })
  const empty = await ensureSyncDeviceClientFixture({ siteId: x.siteId, label: 'never synced' })

  // Queue items: two open (one per sync kind), one resolved sync_conflict — all X's; one
  // open sync_conflict that is Y's.
  const openConflict = await seedReviewQueueItemFixture({
    kind: 'sync_conflict',
    subjectRef: { idempotency_key: KEY.K2 },
    siteId: x.siteId,
  })
  const openStale = await seedReviewQueueItemFixture({
    kind: 'stale_reference_disagreement',
    subjectRef: { attendance_record_id: 'p3-sync-status-fixture-record-k3' },
    siteId: x.siteId,
  })
  const resolvedConflict = await seedReviewQueueItemFixture({
    kind: 'sync_conflict',
    subjectRef: { idempotency_key: KEY.K5 },
    siteId: x.siteId,
    status: 'resolved',
  })
  const yConflict = await seedReviewQueueItemFixture({
    kind: 'sync_conflict',
    subjectRef: { idempotency_key: 'p3-sync-status-y-k2-conflict' },
    siteId: x.siteId,
  })

  const xReceipts: Seeded[] = [
    { key: KEY.K1, result: 'applied', kind: 'manual_entry', receivedAt: RECEIVED.K1 },
    { key: KEY.K2, result: 'conflict_queued', kind: 'manual_entry', receivedAt: RECEIVED.K2, itemId: openConflict.id },
    { key: KEY.K3, result: 'conflict_queued', kind: 'adjustment', receivedAt: RECEIVED.K3, itemId: openStale.id },
    { key: KEY.K4, result: 'rejected', kind: 'manual_entry', receivedAt: RECEIVED.K4 },
    { key: KEY.K5, result: 'conflict_queued', kind: 'adjustment', receivedAt: RECEIVED.K5, itemId: resolvedConflict.id },
    { key: KEY.K6, result: 'applied', kind: 'adjustment', receivedAt: RECEIVED.K6 },
  ]
  for (const row of xReceipts) await insertReceipt(x.id, row)
  // Y's own history — NEWER than anything of X's, so «max over the table» fails on X.
  await insertReceipt(y.id, { key: 'p3-sync-status-y-k1-applied', result: 'applied', kind: 'manual_entry', receivedAt: '2026-08-21T07:00:00+03:00' })
  await insertReceipt(y.id, { key: 'p3-sync-status-y-k2-conflict', result: 'conflict_queued', kind: 'manual_entry', receivedAt: '2026-08-21T07:05:00+03:00', itemId: yConflict.id })

  // Slices. Windows are business dates the slice covers; the AGE comes from generated_at.
  const covers = { coversFrom: '2026-08-17', coversTo: '2026-08-23' }
  await seedReferenceSliceFixture({ siteId: x.siteId, issuedTo: x.id, generatedAt: isoDaysAgo(9), ...covers })
  const s2GeneratedAt = isoDaysAgo(2)
  const s2 = await seedReferenceSliceFixture({ siteId: x.siteId, issuedTo: x.id, generatedAt: s2GeneratedAt, ...covers })
  // S3: Y's, newer than S2. S4: nobody's (issued_to NULL — PD-306's own shape), newest of all.
  await seedReferenceSliceFixture({ siteId: x.siteId, issuedTo: y.id, generatedAt: isoDaysAgo(1), ...covers })
  await seedReferenceSliceFixture({ siteId: x.siteId, generatedAt: isoDaysAgo(0, 1), ...covers })
  const sZGeneratedAt = isoDaysAgo(9)
  const sZ = await seedReferenceSliceFixture({ siteId: x.siteId, issuedTo: z.id, generatedAt: sZGeneratedAt, ...covers })

  return {
    x: x.id,
    y: y.id,
    z: z.id,
    empty: empty.id,
    siteId: x.siteId,
    s2: { id: s2.id, generatedAt: s2GeneratedAt },
    sZ: { id: sZ.id, generatedAt: sZGeneratedAt },
  }
}

function keysOf(body: SyncStatusResponse): string[] {
  return body.rows.map((row) => row.idempotency_key)
}

const X_TOTALS = { applied: 2, duplicate: 0, conflict_queued: 3, rejected: 1, open_conflicts: 2 } as const

describe('GET /api/sync/status — P3-T27 (PD-179, PD-302; sync.ts:648-715; PD-322, PD-327)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the whole history (order, INV-9, open_conflicts, the slice)', () => {
    it("answers 200 with device X's six receipts newest first (idempotency_key DESC on the shared instant), totals over the whole history, open_conflicts = 2 unresolved items of either sync kind, last_synced_at = the newest receipt", async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      const response = await withAttendanceSettings({ syncStalenessWindowDays: WINDOW_DAYS }, () =>
        agent.get(`/api/sync/status?device_client_id=${world.x}`),
      )
      assertSanity(response, [200])
      const body = response.body as SyncStatusResponse

      expect(Object.keys(body).toSorted(), 'sync.ts:678-715 — exactly these nine fields').toEqual([...RESPONSE_KEYS])
      expect(body.device_client_id).toBe(world.x)
      expect(keysOf(body), 'received_at DESC, idempotency_key DESC — K4 before K3 on the shared 09:00').toEqual([...EXPECTED_ORDER])
      expect(body.total_row_count).toBe(6)
      expect(body.totals).toEqual(X_TOTALS)
      expect(Object.keys(body.totals).toSorted()).toEqual([...SYNC_RESULTS, 'open_conflicts'].toSorted())

      expect(body.last_synced_at).not.toBeNull()
      expect(Date.parse(body.last_synced_at ?? ''), 'MAX(received_at) over X — never Y\'s newer 21 Aug receipt').toBe(Date.parse(RECEIVED.K6))
      expect(body.staleness_window_days, 'legal_entity.sync_staleness_window_days, read per request (PD-181) — not the 0305 default 7').toBe(WINDOW_DAYS)
      expect(body.warning_at_days).toBe(DEFAULT_STALENESS_WARNING_DAYS)
      expect(body.warning_at_days).toBe(5)
      expect(body.server_time).toMatch(INSTANT)
      expect(Math.abs(Date.parse(body.server_time) - Date.now()), 'server_time is now, within a minute').toBeLessThan(60_000)

      for (const row of body.rows) {
        expect(Object.keys(row).toSorted(), row.idempotency_key).toEqual([...RECEIPT_KEYS])
        expect(row.device_client_id).toBe(world.x)
        // PD-321 §2 — the wire form, on every instant of every row.
        expect(row.received_at, 'received_at').toMatch(INSTANT)
        expect(row.captured_at, 'captured_at').toMatch(INSTANT)
        expect(Date.parse(row.captured_at)).toBe(Date.parse(CAPTURED_AT))
        if (row.result === 'applied') {
          expect(row.applied_at, 'applied_at on an applied receipt').toMatch(INSTANT)
          expect(row.conflict_queue_item_id).toBeNull()
          expect(row.rejection_reason).toBeNull()
        } else {
          expect(row.applied_at).toBeNull()
        }
        if (row.result === 'conflict_queued') expect(row.conflict_queue_item_id).toEqual(expect.any(String))
        if (row.result === 'rejected') expect(row.rejection_reason).toBe('fixture: refused by shape')
        expect(row.attendance_record_id).toBeNull()
        expect(row.daily_sheet_id).toBeNull()
        expect(row.reference_slice_id).toBeNull()
      }
      const byKey = new Map<string, SyncOutboxReceiptRow>(body.rows.map((row) => [row.idempotency_key, row]))
      expect(Date.parse(byKey.get(KEY.K3)?.received_at ?? '')).toBe(Date.parse(RECEIVED.K3))
      expect(byKey.get(KEY.K1)?.command_kind).toBe('manual_entry')
      expect(byKey.get(KEY.K6)?.command_kind).toBe('adjustment')

      // The slice: X's freshest ISSUED slice is S2 (~2 days) — not Y's S3 (1 day), not the
      // unissued S4 (1 hour), not X's own older S1 (9 days).
      const slice = body.latest_reference_slice
      expect(slice, 'X was issued two slices').not.toBeNull()
      if (!slice) throw new Error('unreachable')
      expect(Object.keys(slice).toSorted()).toEqual([...SLICE_KEYS])
      expect(slice.reference_slice_id).toBe(world.s2.id)
      expect(slice.generated_at).toMatch(INSTANT)
      expect(Date.parse(slice.generated_at)).toBe(Date.parse(world.s2.generatedAt))
      expect(slice.covers_from).toBe('2026-08-17')
      expect(slice.covers_to).toBe('2026-08-23')
      expect(slice.roster_version_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(Number.isInteger(slice.age.seconds)).toBe(true)
      expect(slice.age.seconds).toBeGreaterThanOrEqual(2 * 86_400)
      expect(slice.age.seconds).toBeLessThan(3 * 86_400)
      expect(slice.age_days).toBe(2)
      expect(slice.stale, '2 days under a window of 10 is fresh').toBe(false)
    })

    it('device Z — its ONLY slice is 9 days old: stale under a window of 7 (9 > 7), NOT stale under 10 (sliceStaleness: strictly greater); no receipts → zero totals, last_synced_at null', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const tight = await withAttendanceSettings({ syncStalenessWindowDays: 7 }, () =>
        agent.get(`/api/sync/status?device_client_id=${world.z}`),
      )
      assertSanity(tight, [200])
      const tightBody = tight.body as SyncStatusResponse
      expect(tightBody.staleness_window_days).toBe(7)
      expect(tightBody.latest_reference_slice?.reference_slice_id).toBe(world.sZ.id)
      expect(tightBody.latest_reference_slice?.age_days).toBe(9)
      expect(tightBody.latest_reference_slice?.stale).toBe(true)
      expect(tightBody.rows).toEqual([])
      expect(tightBody.total_row_count).toBe(0)
      expect(tightBody.totals).toEqual(ZERO_TOTALS)
      expect(tightBody.last_synced_at).toBeNull()

      const wide = await withAttendanceSettings({ syncStalenessWindowDays: WINDOW_DAYS }, () =>
        agent.get(`/api/sync/status?device_client_id=${world.z}`),
      )
      assertSanity(wide, [200])
      expect((wide.body as SyncStatusResponse).latest_reference_slice?.stale, '9 days under 10 is not stale').toBe(false)
    })

    it('a tablet provisioned and never synced: rows [], zero totals, last_synced_at null, latest_reference_slice null — a real day-one state, 200 not 404', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/sync/status?device_client_id=${world.empty}`)
      assertSanity(response, [200])
      const body = response.body as SyncStatusResponse
      expect(body.device_client_id).toBe(world.empty)
      expect(body.rows).toEqual([])
      expect(body.total_row_count).toBe(0)
      expect(body.totals).toEqual(ZERO_TOTALS)
      expect(body.last_synced_at).toBeNull()
      expect(body.latest_reference_slice).toBeNull()
      expect(body.server_time).toMatch(INSTANT)
    })

    it("device Y's answer is Y's alone — two receipts, one open conflict, S3 as its slice — and resolving X's open item drops X's open_conflicts to 1 while conflict_queued stays 3", async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const y = await agent.get(`/api/sync/status?device_client_id=${world.y}`)
      assertSanity(y, [200])
      const yBody = y.body as SyncStatusResponse
      expect(keysOf(yBody)).toEqual(['p3-sync-status-y-k2-conflict', 'p3-sync-status-y-k1-applied'])
      expect(yBody.total_row_count).toBe(2)
      expect(yBody.totals).toEqual({ applied: 1, duplicate: 0, conflict_queued: 1, rejected: 0, open_conflicts: 1 })
      expect(yBody.latest_reference_slice?.age_days).toBe(1)

      // NEGATIVE CONTROL for item 3: a count of receipts cannot move; a count of unresolved
      // items must. Resolve X's open sync_conflict by hand (the SUBJECT, not the outcome).
      await ownerPool().query(
        `UPDATE review_queue_item
            SET status = 'resolved', resolution_kind = 'server_version_kept',
                resolved_by = 'fixture-reviewer', resolved_at = now()
          WHERE kind = 'sync_conflict' AND status = 'open'
            AND subject_ref->>'idempotency_key' = $1`,
        [KEY.K2],
      )
      const x = await agent.get(`/api/sync/status?device_client_id=${world.x}`)
      assertSanity(x, [200])
      const xBody = x.body as SyncStatusResponse
      expect(xBody.totals.conflict_queued, 'a receipt count never moves').toBe(3)
      expect(xBody.totals.open_conflicts, 'the stale_reference_disagreement item is the one left open').toBe(1)
    })
  })

  describe('`since` and `limit` narrow the page and NOTHING else (INV-9; PD-300 coercion)', () => {
    it('`?since=<between K4 and K5>` keeps K6, K5 only; `?limit=2` (a URL STRING) keeps the two newest; totals and total_row_count are unchanged on both', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const since = await agent.get(`/api/sync/status?device_client_id=${world.x}&since=${encodeURIComponent(SINCE_BETWEEN)}`)
      assertSanity(since, [200])
      const sinceBody = since.body as SyncStatusResponse
      expect(keysOf(sinceBody)).toEqual([KEY.K6, KEY.K5])
      expect(sinceBody.total_row_count, 'over the whole history, not the page').toBe(6)
      expect(sinceBody.totals).toEqual(X_TOTALS)
      expect(sinceBody.last_synced_at && Date.parse(sinceBody.last_synced_at)).toBe(Date.parse(RECEIVED.K6))

      const limited = await agent.get(`/api/sync/status?device_client_id=${world.x}&limit=2`)
      assertSanity(limited, [200])
      const limitedBody = limited.body as SyncStatusResponse
      expect(keysOf(limitedBody)).toEqual([KEY.K6, KEY.K5])
      expect(limitedBody.total_row_count).toBe(6)
      expect(limitedBody.totals).toEqual(X_TOTALS)

      // `since` exactly AT the shared instant is inclusive (>=): K6, K5, K4, K3.
      const at = await agent.get(`/api/sync/status?device_client_id=${world.x}&since=${encodeURIComponent(RECEIVED.K3)}`)
      assertSanity(at, [200])
      expect(keysOf(at.body as SyncStatusResponse)).toEqual([KEY.K6, KEY.K5, KEY.K4, KEY.K3])
    })

    it('`limit=0`, `limit=501`, `limit=abc`, a missing device_client_id, `since=yesterday` and `?page=1` are 422 ValidationFailed', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()
      for (const query of [
        `device_client_id=${world.x}&limit=0`,
        `device_client_id=${world.x}&limit=501`,
        `device_client_id=${world.x}&limit=abc`,
        'limit=10',
        `device_client_id=${world.x}&since=yesterday`,
        `device_client_id=${world.x}&page=1`,
      ]) {
        const response = await agent.get(`/api/sync/status?${query}`)
        assertSanity(response, [422])
        expect((response.body as ErrorEnvelope).code, query).toBe('ValidationFailed')
      }
    })
  })

  describe('the device is a by-id read (PD-305\'s shape; ORCHESTRATION §2.5 A)', () => {
    it('an unknown device_client_id is 404 in the envelope with the repository\'s own «does not exist» — never an empty 200', async () => {
      await seedWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/sync/status?device_client_id=p3-sync-status-no-such-tablet')
      assertSanity(response, [404])
      const envelope = response.body as ErrorEnvelope
      expect(envelope.code).toBe('NotFoundException')
      expect(envelope.message_en).toMatch(/does not exist/)
      expect(envelope.trace_id).toBeTruthy()
    })

    it("a caller in a SECOND legal entity naming entity 1's device X gets 404 — after entity 1's own positive control", async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()

        const own = await app.asStaff()
        const control = await own.agent.get(`/api/sync/status?device_client_id=${world.x}`)
        assertSanity(control, [200])
        expect((control.body as SyncStatusResponse).total_row_count).toBe(6)

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get(`/api/sync/status?device_client_id=${world.x}`)
        expect(probe.status, `never 403 — a permission failure wearing 404's clothes (PD-164) — got ${probe.status} (${probe.text})`).not.toBe(403)
        expect(probe.status, `a foreign-entity tablet is a tablet that does not exist — got ${probe.status} (${probe.text})`).toBe(404)
        const envelope = probe.body as ErrorEnvelope
        expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
        expect(envelope.code).toBe('NotFoundException')
        expect(envelope.message_en, 'the scoped miss, not a router miss').toMatch(/does not exist/)
        expect(envelope.trace_id).toBeTruthy()
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('the guard (PD-322: attendance.sync_status.read alone)', () => {
    it('attendance_record.manage alone is 403; sync_status.read alone is 200', async () => {
      const world = await seedWorld()
      const denied = await app.asStaffWith(['attendance.attendance_record.manage'])
      const refused = await denied.agent.get(`/api/sync/status?device_client_id=${world.x}`)
      expect(refused.status, refused.text).toBe(403)

      const reader = await app.asStaffWith(['attendance.sync_status.read'])
      const ok = await reader.agent.get(`/api/sync/status?device_client_id=${world.x}`)
      expect(ok.status, ok.text).toBe(200)
      expect((ok.body as SyncStatusResponse).total_row_count).toBe(6)
    })
  })

  describe('sanity (green by design — §2.5 A «reaches the writer»)', () => {
    it('no stored column carries the answer: sync_device_client has no total_row_count / open_conflicts / last_synced_at, and sync_outbox_receipt has no legal_entity_id (the scope is the device\'s)', async () => {
      const { rows } = await ownerPool().query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'public'
            AND ((table_name = 'sync_device_client' AND column_name IN ('total_row_count', 'open_conflicts', 'last_synced_at'))
              OR (table_name = 'sync_outbox_receipt' AND column_name = 'legal_entity_id'))`,
      )
      expect(rows).toEqual([])
    })
  })
})
