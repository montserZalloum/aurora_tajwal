import {
  IMPORT_STATUSES,
  type ErrorEnvelope,
  type ImportBatchListResponse,
  type ImportBatchRow,
  type ImportWarning,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture, seedSiteGeoFixture } from '../../fixtures/p1/index.js'
import { ensureDeviceFixture, seedImportBatchFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-T32 — `GET /api/imports` (T-5's console list) and `GET /api/imports/{id}` (the bare
 * batch). `punch.ts:150-160` (`listImportsQuerySchema`) and `:313-325`
 * (`ImportBatchListResponse`) are the contract — «take the shape from the Zod schema, never
 * from §4's prose» (PD-159). The orchestrator's falsifier, written FIRST (PD-179: «each
 * deferral task owes its falsifying spec FIRST, and that spec is the orchestrator's to
 * write»). The rerun is `import-rerun.spec.ts`'s and is not touched here.
 *
 * ## Where the red comes from
 *
 * `attendance-import.module.ts:20-29` says in words that «`GET /imports`, `GET /imports/{id}`
 * and `POST /imports/{id}/rerun` stay unregistered: no spec on this lane's list asserts any
 * of them, and a route with no spec behind it is how a control ends up present, green and
 * dead». `imports.controller.ts` registers `POST /` and `GET /:id/cleaning-report` only, so
 * every request below answers Nest's router-miss 404 in the real error envelope
 * (`Cannot GET /api/imports…`) before any guard or service runs. Every assertion states the
 * FUTURE 200/404/422/403 and never asserts today's 404 — the trap that caught three of
 * wave 1's four lanes.
 *
 * ## What this file is really guarding
 *
 *   1. **Order and the tiebreak** (PD-317): `imported_at DESC, id DESC` — the DDL's own
 *      indexes, `import_batch_site_status (site_id, status, imported_at DESC)` and
 *      `import_batch_device (device_id, imported_at DESC)` (0300:114-115). Two batches share
 *      one instant below so the id tiebreak can fail.
 *   2. **INV-9 on the list**: `total_row_count` and the five `totals` are over the FULL
 *      filtered set, never the page (`punch.ts:313`, «the totals are over the FULL filtered
 *      set, not over the page»). The page size is 50 (PD-317; `punches.service.ts`'s
 *      `PAGE_SIZE`, the queue's), so 52 batches make a page of 50 with a `total_row_count` of
 *      52 — the one shape that separates «over the set» from «over the page». Every filter
 *      (`site`, `device`, `status`, `source_kind`) narrows the totals too — every count in the
 *      fixture is distinct, so a total that stayed whole is visible.
 *   3. **`from`/`to` are INCLUSIVE Asia/Amman calendar dates on `imported_at`** (PD-317; the
 *      schema's own comment, `punch.ts:156`: «On `imported_at`, not on the declared window»;
 *      CONVENTIONS §3: «all business dates are computed in `Asia/Amman`»). One batch is
 *      imported at `2026-08-22T21:30:00Z`, which is 23 Aug 00:30 in Amman (UTC+3): a bound
 *      computed on the UTC date puts it on the wrong side of BOTH `from=2026-08-23` and
 *      `to=2026-08-22`, and both are asserted.
 *   4. **Query-string coercion is the route owner's precondition** (PD-294, PD-316):
 *      `listImportsQuerySchema.page` is `z.int()` with no `z.preprocess` when this file is
 *      written, and `app/src/api/imports.ts:119` sends `String(page)`. `?page=2` is sent AS
 *      THE STRING, and `page=0` is asserted to 422 so a coercion that swallows garbage cannot
 *      pass either.
 *   5. **Tenancy** (ORCHESTRATION §2.5 A; PD-317): `/{id}` addresses an entity-scoped row by
 *      id (`import_batch.legal_entity_id NOT NULL`, 0300:43), so a session in a SECOND legal
 *      entity reaching for the first entity's batch answers 404 in the envelope — never 403
 *      (a 403 leaks existence) — with the positive control run FIRST inside the same `it()`
 *      (`tenancy-probe.spec.ts`'s M2 rule). The list's filters are predicates, so the same
 *      session gets an EMPTY 200 with zero totals, `?site=<entity 1's site>` included.
 *   6. **Permission** (PD-316): both reads guard on `attendance.import.run`
 *      (`matrix.ts:286, :1273`), the code `imports.controller.ts` already puts on `POST /`
 *      and the cleaning report. Proved by a refusal from an account holding only
 *      `attendance.punch.manage` AND a success from one holding only the code (PD-164).
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()` (Nest's default; `idempotency.interceptor.ts:33-34`).
 *   · `404` for an unknown or foreign id — `import-support.ts`'s `notFoundOn404` translates
 *     the repository's «… does not exist» into `NotFoundException`, and
 *     `error-envelope.filter.ts:53` makes the envelope's `code` the constructor name; the
 *     same shape `GET /imports/{id}/cleaning-report` already answers
 *     (`tenancy-probe.spec.ts:170`).
 *   · `422 ValidationFailed` — `validation.pipe.ts:33` for a schema refusal: `page=0` fails
 *     `.min(1)`; `status=bogus` fails `importStatus`'s enum; `period=` fails `strictObject`
 *     («an unknown filter must 422 rather than be dropped», `punch.ts:145-149`);
 *     `from=2026-13-45` fails `dateString`.
 *   · The row is `ImportBatchRow` (`punch.ts:199-278`) — every column of `import_batch`,
 *     `cleaning_report` an OBJECT (`{}` until the cleaning job writes it, INV-7's blank),
 *     `warnings` an array, `checksum` nullable only for `biotime_pull` (0300:98).
 *   · `batches_with_warnings` counts batches whose `warnings` array is non-empty (PD-317,
 *     `jsonb_array_length(warnings) > 0`); `parsed_rows` is Σ `row_count`,
 *     `quarantined_punches` Σ `quarantined_count` (`punch.ts:316-324`).
 *
 * ## Boundary (PD-152)
 *
 * `import-biotime-idempotent.spec.ts` owns `POST /imports`; `inv-18` and the C/L specs own
 * the cleaning report; `import-rerun.spec.ts` owns `POST /imports/{id}/rerun`. None of that
 * is re-proved here. This file owns the two READS and nothing else.
 *
 * ## The world is seeded INSIDE each `it()`
 *
 * PD-147/PD-173: truncation is per TEST and a describe-level `beforeAll` seeds BEFORE the
 * harness truncates (the P3-T30 lesson), so `seedWorld()` is called by every test that needs
 * it and no session is minted outside an `it()`.
 */

/** `review-queue-reads.spec.ts`'s helper, replicated per file (R-21). 403 and 500 are
 *  excluded unconditionally: `asStaff()` holds `attendance.import.run` (`matrix.ts:286`),
 *  and a registered route that throws is the `scoped()` trap unmet, not this file's subject. */
function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

const PAGE_SIZE = 50

/** One L8-shaped warning, so `batches_with_warnings` has exactly one batch to count. */
const ONE_WARNING: readonly ImportWarning[] = [
  {
    code: 'text_date_recovered',
    message_ar: 'تم استرداد تاريخ نصي',
    message_en: 'fixture: a text date was recovered (L8)',
    source_row_no: 7,
    detail: {},
  },
]

/**
 * The seven batches, newest first, and the instant each is imported at (owner UPDATE — the
 * fixture leaves `imported_at` to `now()`). Every `row_count`/`quarantined_count` is distinct
 * and no subset sum coincides with another, so a filter that narrowed rows but not totals —
 * or the other way round — is visible in the number.
 *
 *   B1  site A · dev A · completed               · biotime_export · 100 /  3 · 26 Aug 06:00Z
 *   B2  site A · dev A · completed_with_warnings · csv_upload     · 200 /  5 · 25 Aug 06:00Z (1 warning)
 *   B3  site B · dev B · failed                  · biotime_export ·   0 /  0 · 24 Aug 06:00Z
 *   B4  site B · dev B · superseded              · csv_upload     · 400 /  7 · 23 Aug 06:00Z (Amman 23 Aug 09:00)
 *   B5  site A · —     · completed               · biotime_pull   · 800 / 11 · 22 Aug 21:30Z (Amman 23 Aug 00:30 — THE STRADDLER)
 *   B7  site B · dev B · completed               · biotime_export · 3200/ 17 · 21 Aug 06:00Z ┐ same instant:
 *   B6  site B · dev B · completed               · biotime_export · 1600/ 13 · 21 Aug 06:00Z ┘ the id tiebreak
 */
const IDS = {
  b1: 'IMPB-T32-READS-01',
  b2: 'IMPB-T32-READS-02',
  b3: 'IMPB-T32-READS-03',
  b4: 'IMPB-T32-READS-04',
  b5: 'IMPB-T32-READS-05',
  b6: 'IMPB-T32-READS-06',
  b7: 'IMPB-T32-READS-07',
} as const

const IMPORTED_AT = {
  b1: '2026-08-26T06:00:00Z',
  b2: '2026-08-25T06:00:00Z',
  b3: '2026-08-24T06:00:00Z',
  b4: '2026-08-23T06:00:00Z',
  /** 23 Aug 00:30 Asia/Amman (UTC+3), 22 Aug 21:30 in UTC — thirty minutes past the Amman midnight, so a UTC-date bound puts it on the wrong day (the lane found the earlier 20:30Z pin was 22 Aug 23:30 Amman, on the SAME side as UTC). */
  b5: '2026-08-22T21:30:00Z',
  b6: '2026-08-21T06:00:00Z',
  b7: '2026-08-21T06:00:00Z',
} as const

/** The paging fixture's status by ordinal (review C B1): failed on multiples of 13, superseded on 17. */
const statusOf = (n: number): ImportBatchRow['status'] =>
  n % 13 === 0 ? 'failed' : n % 17 === 0 ? 'superseded' : 'completed'

const NEWEST_FIRST = [IDS.b1, IDS.b2, IDS.b3, IDS.b4, IDS.b5, IDS.b7, IDS.b6]

/** Closed-form over the table above, never over the response. */
const FULL_TOTALS = {
  parsed_rows: 100 + 200 + 0 + 400 + 800 + 1600 + 3200,
  quarantined_punches: 3 + 5 + 0 + 7 + 11 + 13 + 17,
  batches_with_warnings: 1,
  failed_batches: 1,
  superseded_batches: 1,
}

const ZERO_TOTALS = {
  parsed_rows: 0,
  quarantined_punches: 0,
  batches_with_warnings: 0,
  failed_batches: 0,
  superseded_batches: 0,
}

type World = {
  siteA: string
  siteB: string
  deviceA: string
  deviceB: string
  /** The checksum the fixture wrote for B2, so the detail can be compared to what was seeded. */
  b2Checksum: string | null
}

async function setImportedAt(id: string, at: string): Promise<void> {
  const { rowCount } = await ownerPool().query(
    'UPDATE import_batch SET imported_at = $2::timestamptz WHERE id = $1',
    [id, at],
  )
  expect(rowCount, `fixture: import_batch ${id} was not there to date`).toBe(1)
}

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: 'T32RB', nameAr: 'موقع القراءة الثاني' })
  const deviceA = await ensureDeviceFixture('T32-READS-DEV-A', { siteId: org.siteId })
  const deviceB = await ensureDeviceFixture('T32-READS-DEV-B', { siteId: siteB.id })

  await seedImportBatchFixture({
    id: IDS.b1, sourceKind: 'biotime_export', status: 'completed',
    siteId: org.siteId, deviceId: deviceA.id, rowCount: 100, quarantinedCount: 3,
    windowStart: '2026-08-25', windowEnd: '2026-08-26',
  })
  const b2 = await seedImportBatchFixture({
    id: IDS.b2, sourceKind: 'csv_upload', status: 'completed_with_warnings',
    siteId: org.siteId, deviceId: deviceA.id, rowCount: 200, quarantinedCount: 5,
    warnings: ONE_WARNING, windowStart: '2026-08-24', windowEnd: '2026-08-25',
  })
  await seedImportBatchFixture({
    id: IDS.b3, sourceKind: 'biotime_export', status: 'failed',
    siteId: siteB.id, deviceId: deviceB.id, rowCount: 0, quarantinedCount: 0,
  })
  await seedImportBatchFixture({
    id: IDS.b4, sourceKind: 'csv_upload', status: 'superseded',
    siteId: siteB.id, deviceId: deviceB.id, rowCount: 400, quarantinedCount: 7,
  })
  await seedImportBatchFixture({
    id: IDS.b5, sourceKind: 'biotime_pull', status: 'completed', checksum: null,
    siteId: org.siteId, deviceId: null, rowCount: 800, quarantinedCount: 11,
  })
  await seedImportBatchFixture({
    id: IDS.b6, sourceKind: 'biotime_export', status: 'completed',
    siteId: siteB.id, deviceId: deviceB.id, rowCount: 1600, quarantinedCount: 13,
  })
  await seedImportBatchFixture({
    id: IDS.b7, sourceKind: 'biotime_export', status: 'completed',
    siteId: siteB.id, deviceId: deviceB.id, rowCount: 3200, quarantinedCount: 17,
  })
  for (const key of Object.keys(IDS) as Array<keyof typeof IDS>) {
    await setImportedAt(IDS[key], IMPORTED_AT[key])
  }

  return { siteA: org.siteId, siteB: siteB.id, deviceA: deviceA.id, deviceB: deviceB.id, b2Checksum: b2.checksum }
}

function list(query: Record<string, string> = {}): string {
  const search = new URLSearchParams(query).toString()
  return `/api/imports${search ? `?${search}` : ''}`
}

const ROW_KEYS: ReadonlyArray<keyof ImportBatchRow> = [
  'id', 'legal_entity_id', 'source_kind', 'source_file_key', 'source_file_name', 'device_id',
  'site_id', 'imported_by', 'imported_at', 'label', 'window_start', 'window_end', 'row_count',
  'physical_rows', 'inserted_count', 'quarantined_count', 'status', 'checksum',
  'cleaning_report', 'warnings', 'error', 'job_id', 'superseded_by_batch_id',
]

describe('GET /api/imports and /{id} — P3-T32 (PD-179; PD-316, PD-317; punch.ts:150-160, :313-325)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the list (INV-9, the order, the filters)', () => {
    it('answers 200 with rows by imported_at DESC then id DESC, total_row_count and the five totals over the FULL set, every row an ImportBatchRow — the first scoped request, which the unfixed ORDER BY trap answers with a 500', async () => {
      await seedWorld()
      const { agent } = await app.asStaff()

      const response = await agent.get(list())
      assertSanity(response, [200])
      const body = response.body as ImportBatchListResponse

      expect(body.rows.map((row) => row.id)).toEqual(NEWEST_FIRST)
      expect(body.total_row_count).toBe(7)
      expect(body.totals).toEqual(FULL_TOTALS)

      for (const row of body.rows) {
        for (const key of ROW_KEYS) expect(row, `${row.id} lacks ${key}`).toHaveProperty(key)
        expect(typeof row.imported_at, `${row.id}.imported_at`).toBe('string')
        expect(Array.isArray(row.warnings), `${row.id}.warnings`).toBe(true)
        expect(row.cleaning_report, `${row.id}.cleaning_report is an object, never a string`).toEqual(expect.any(Object))
        expect(Array.isArray(row.cleaning_report), `${row.id}.cleaning_report is an object, not an array (review C S5)`).toBe(false)
        expect((IMPORT_STATUSES as readonly string[]).includes(row.status), row.status).toBe(true)
      }
      // The two rows that share an instant sit in id DESC order: B7 before B6.
      const b7 = body.rows.findIndex((row) => row.id === IDS.b7)
      const b6 = body.rows.findIndex((row) => row.id === IDS.b6)
      expect(b7, 'B7 (the higher id at the shared instant) comes first').toBeLessThan(b6)
      // The pull has no file and no checksum (0300:98); the failed batch carries its reason (0300:95).
      const pull = body.rows.find((row) => row.id === IDS.b5)
      expect(pull?.checksum).toBeNull()
      expect(pull?.device_id).toBeNull()
      const failed = body.rows.find((row) => row.id === IDS.b3)
      expect(typeof failed?.error).toBe('string')
      expect(body.rows.find((row) => row.id === IDS.b1)?.label).toBe('استيراد الجهاز في 2026-08-26')
      expect(body.rows.find((row) => row.id === IDS.b5)?.label).toBe('دفعة استيراد في 2026-08-23')
      // A non-empty warnings array on exactly the one batch the fixture gave one.
      expect(body.rows.find((row) => row.id === IDS.b2)?.warnings).toEqual(ONE_WARNING)
      expect(body.rows.filter((row) => row.warnings.length > 0).map((row) => row.id)).toEqual([IDS.b2])
    })

    it('pages at 50 and keeps total_row_count and totals over the whole set — and `page=2` arrives as the STRING "2" (PD-294, PD-316)', async () => {
      const ids: string[] = []
      // Review C (B1): a uniform 52-batch page cannot falsify the three status counters —
      // page and set both answer 0 — so the statuses, the warnings and the quarantines VARY,
      // and every total is pinned on page 2 in closed form, never as «equal to page 1».
      const total = PAGE_SIZE + 2
      let expectedQuarantined = 0
      let expectedWithWarnings = 0
      let expectedFailed = 0
      let expectedSuperseded = 0
      for (let n = 1; n <= total; n += 1) {
        const status = statusOf(n)
        const withWarning = n % 11 === 0
        const batch = await seedImportBatchFixture({
          id: `IMPB-T32-PAGE-${String(n).padStart(3, '0')}`,
          status,
          rowCount: n,
          quarantinedCount: n % 7,
          warnings: withWarning ? ONE_WARNING : [],
        })
        ids.push(batch.id)
        expectedQuarantined += n % 7
        if (withWarning) expectedWithWarnings += 1
        if (status === 'failed') expectedFailed += 1
        if (status === 'superseded') expectedSuperseded += 1
      }
      const expectedParsed = (total * (total + 1)) / 2
      // 52 batches: failed on 13, 26, 39, 52 (4); superseded on 17, 34, 51 (3); warnings on
      // 11, 22, 33, 44 (4). Stated so a reader can check the loop against the arithmetic.
      expect([expectedFailed, expectedSuperseded, expectedWithWarnings]).toEqual([4, 3, 4])
      const expectedTotals = {
        parsed_rows: expectedParsed,
        quarantined_punches: expectedQuarantined,
        batches_with_warnings: expectedWithWarnings,
        failed_batches: expectedFailed,
        superseded_batches: expectedSuperseded,
      }
      const { agent } = await app.asStaff()

      const pageOne = await agent.get(list())
      assertSanity(pageOne, [200])
      const one = pageOne.body as ImportBatchListResponse
      expect(one.rows).toHaveLength(PAGE_SIZE)
      expect(one.total_row_count).toBe(PAGE_SIZE + 2)
      expect(one.totals).toEqual(expectedTotals)

      const pageTwo = await agent.get(list({ page: '2' }))
      assertSanity(pageTwo, [200])
      const two = pageTwo.body as ImportBatchListResponse
      expect(two.rows).toHaveLength(2)
      expect(two.total_row_count).toBe(PAGE_SIZE + 2)
      // Page 2 holds two rows (n = 1, 2: both completed, no warning, quarantined 1 + 2) —
      // every total here is the SET's, and a page-local count would answer 3/0/0/0.
      expect(two.totals, 'totals over the whole filtered set, on the page that holds two rows').toEqual(expectedTotals)
      expect(two.rows.map((row) => row.quarantined_count), 'the two rows on page 2 are n = 2 and n = 1').toEqual([2, 1])
      const seen = new Set([...one.rows, ...two.rows].map((row) => row.id))
      expect(seen.size, 'the two pages partition the set — no row on both, none missing').toBe(PAGE_SIZE + 2)
      for (const id of ids) expect(seen.has(id), id).toBe(true)

      await expectPagedList(agent, list(), {
        limit: 2,
        orderKey: 'id',
        totalsKeys: Object.keys(expectedTotals),
      })
    })

    it('`?site=` narrows the rows AND the totals to that site (INV-9 over the filtered set, not the page)', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const response = await agent.get(list({ site: world.siteA }))
      assertSanity(response, [200])
      const body = response.body as ImportBatchListResponse
      expect(body.rows.map((row) => row.id)).toEqual([IDS.b1, IDS.b2, IDS.b5])
      expect(body.total_row_count).toBe(3)
      expect(body.totals).toEqual({
        parsed_rows: 100 + 200 + 800,
        quarantined_punches: 3 + 5 + 11,
        batches_with_warnings: 1,
        failed_batches: 0,
        superseded_batches: 0,
      })
    })

    it('`?device=` matches import_batch.device_id and narrows rows and totals', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const response = await agent.get(list({ device: world.deviceB }))
      assertSanity(response, [200])
      const body = response.body as ImportBatchListResponse
      expect(body.rows.map((row) => row.id)).toEqual([IDS.b3, IDS.b4, IDS.b7, IDS.b6])
      expect(body.total_row_count).toBe(4)
      expect(body.totals).toEqual({
        parsed_rows: 0 + 400 + 1600 + 3200,
        quarantined_punches: 0 + 7 + 13 + 17,
        batches_with_warnings: 0,
        failed_batches: 1,
        superseded_batches: 1,
      })
    })

    it('`?status=` and `?source_kind=` each narrow rows and totals', async () => {
      await seedWorld()
      const { agent } = await app.asStaff()

      const completed = await agent.get(list({ status: 'completed' }))
      assertSanity(completed, [200])
      const byStatus = completed.body as ImportBatchListResponse
      expect(byStatus.rows.map((row) => row.id)).toEqual([IDS.b1, IDS.b5, IDS.b7, IDS.b6])
      expect(byStatus.total_row_count).toBe(4)
      expect(byStatus.totals).toEqual({
        parsed_rows: 100 + 800 + 1600 + 3200,
        quarantined_punches: 3 + 11 + 13 + 17,
        batches_with_warnings: 0,
        failed_batches: 0,
        superseded_batches: 0,
      })

      const csv = await agent.get(list({ source_kind: 'csv_upload' }))
      assertSanity(csv, [200])
      const byKind = csv.body as ImportBatchListResponse
      expect(byKind.rows.map((row) => row.id)).toEqual([IDS.b2, IDS.b4])
      expect(byKind.total_row_count).toBe(2)
      expect(byKind.totals).toEqual({
        parsed_rows: 200 + 400,
        quarantined_punches: 5 + 7,
        batches_with_warnings: 1,
        failed_batches: 0,
        superseded_batches: 1,
      })

      // Two filters compose with AND.
      const both = await agent.get(list({ status: 'completed', source_kind: 'biotime_pull' }))
      assertSanity(both, [200])
      const composed = both.body as ImportBatchListResponse
      expect(composed.rows.map((row) => row.id)).toEqual([IDS.b5])
      expect(composed.total_row_count).toBe(1)
      expect(composed.totals.parsed_rows).toBe(800)
    })

    it('`?from=`/`?to=` are INCLUSIVE Asia/Amman calendar dates on imported_at — the batch at 22 Aug 21:30Z is 23 Aug in Amman and lands on that side of BOTH bounds (PD-317, CONVENTIONS §3)', async () => {
      await seedWorld()
      const { agent } = await app.asStaff()

      // The one Amman day, 23 Aug: B4 (23 Aug 09:00 Amman) and the straddler B5 (23 Aug 00:30 Amman).
      const day = await agent.get(list({ from: '2026-08-23', to: '2026-08-23' }))
      assertSanity(day, [200])
      const onDay = day.body as ImportBatchListResponse
      expect(onDay.rows.map((row) => row.id)).toEqual([IDS.b4, IDS.b5])
      expect(onDay.total_row_count).toBe(2)
      expect(onDay.totals).toEqual({
        parsed_rows: 400 + 800,
        quarantined_punches: 7 + 11,
        batches_with_warnings: 0,
        failed_batches: 0,
        superseded_batches: 1,
      })

      // Everything up to and including 22 Aug Amman: B6 and B7 only — the straddler is NOT
      // here, which a UTC-date bound would get wrong.
      const upTo = await agent.get(list({ to: '2026-08-22' }))
      assertSanity(upTo, [200])
      const before = upTo.body as ImportBatchListResponse
      expect(before.rows.map((row) => row.id)).toEqual([IDS.b7, IDS.b6])
      expect(before.total_row_count).toBe(2)
      expect(before.totals.parsed_rows).toBe(1600 + 3200)

      // From 24 Aug Amman on: B1, B2, B3.
      const since = await agent.get(list({ from: '2026-08-24' }))
      assertSanity(since, [200])
      const after = since.body as ImportBatchListResponse
      expect(after.rows.map((row) => row.id)).toEqual([IDS.b1, IDS.b2, IDS.b3])
      expect(after.total_row_count).toBe(3)
      expect(after.totals).toEqual({
        parsed_rows: 100 + 200 + 0,
        quarantined_punches: 3 + 5 + 0,
        batches_with_warnings: 1,
        failed_batches: 1,
        superseded_batches: 0,
      })
    })

    it('an unknown filter, page=0, a bogus status and an impossible date are 422 ValidationFailed (strictObject, punch.ts:145-160; validation.pipe.ts:33)', async () => {
      const { agent } = await app.asStaff()
      const garbage: ReadonlyArray<Record<string, string>> = [
        { page: '0' },
        { status: 'bogus' },
        { period: '2026-08' },
        { from: '2026-13-45' },
        { page: 'abc' },
      ]
      for (const query of garbage) {
        const response = await agent.get(list(query))
        expect(response.status, `${JSON.stringify(query)} → ${response.text}`).toBe(422)
        expect((response.body as ErrorEnvelope).code, JSON.stringify(query)).toBe('ValidationFailed')
      }
    })
  })

  describe('the detail', () => {
    it('answers 200 with the full ImportBatchRow for an own batch — the seeded columns read back, the derived ones in their blank state', async () => {
      const world = await seedWorld()
      const { agent } = await app.asStaff()

      const response = await agent.get(`/api/imports/${IDS.b2}`)
      assertSanity(response, [200])
      const row = response.body as ImportBatchRow
      for (const key of ROW_KEYS) expect(row, `lacks ${key}`).toHaveProperty(key)
      expect(row).toMatchObject({
        id: IDS.b2,
        source_kind: 'csv_upload',
        status: 'completed_with_warnings',
        site_id: world.siteA,
        device_id: world.deviceA,
        row_count: 200,
        quarantined_count: 5,
        inserted_count: 0,
        physical_rows: 0,
        window_start: '2026-08-24',
        window_end: '2026-08-25',
        checksum: world.b2Checksum,
        label: 'استيراد الجهاز في 2026-08-25',
        warnings: ONE_WARNING,
        cleaning_report: {},
        error: null,
        superseded_by_batch_id: null,
        source_file_key: null,
      })
      expect(typeof row.legal_entity_id).toBe('string')
      expect(new Date(row.imported_at).toISOString()).toBe(new Date(IMPORTED_AT.b2).toISOString())

      // The failed batch carries its reason; the pull carries no checksum (0300:95, :98).
      const failed = await agent.get(`/api/imports/${IDS.b3}`)
      assertSanity(failed, [200])
      expect(typeof (failed.body as ImportBatchRow).error).toBe('string')
      const pull = await agent.get(`/api/imports/${IDS.b5}`)
      assertSanity(pull, [200])
      expect((pull.body as ImportBatchRow).checksum).toBeNull()
    })

    it('an id nobody has is 404 in the envelope, with the repository\'s own "does not exist" text (import-support.ts notFoundOn404; tenancy-probe.spec.ts:170)', async () => {
      const { agent } = await app.asStaff()
      const response = await agent.get('/api/imports/IMPB-T32-NOBODY')
      assertSanity(response, [404])
      const body = response.body as ErrorEnvelope
      expect(body.code).toBe('NotFoundException')
      expect(body.message_en).toContain('does not exist')
    })

    it('a caller in a SECOND legal entity reaching for the first entity\'s batch gets 404 — never 403, never the row — and the list shows that caller nothing at all (tenancy probe, ORCHESTRATION §2.5 A)', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const world = await seedWorld()

        // POSITIVE CONTROL FIRST: the owning entity sees it, on both routes.
        const own = await app.asStaff()
        const control = await own.agent.get(`/api/imports/${IDS.b1}`)
        assertSanity(control, [200])
        const controlList = await own.agent.get(list())
        assertSanity(controlList, [200])
        expect((controlList.body as ImportBatchListResponse).total_row_count).toBe(7)

        const foreign = await app.asStaffOf(second.id)
        const probe = await foreign.agent.get(`/api/imports/${IDS.b1}`)
        expect(probe.status, probe.text).toBe(404)
        expect((probe.body as ErrorEnvelope).code).toBe('NotFoundException')
        expect((probe.body as ErrorEnvelope).message_en).toContain('does not exist')

        const empty = await foreign.agent.get(list())
        expect(empty.status, empty.text).toBe(200)
        const body = empty.body as ImportBatchListResponse
        expect(body.rows).toEqual([])
        expect(body.total_row_count).toBe(0)
        expect(body.totals).toEqual(ZERO_TOTALS)

        // A filter naming entity 1's site is still a predicate over the caller's scope.
        const bySite = await foreign.agent.get(list({ site: world.siteA }))
        expect(bySite.status, bySite.text).toBe(200)
        expect((bySite.body as ImportBatchListResponse).rows).toEqual([])
        expect((bySite.body as ImportBatchListResponse).total_row_count).toBe(0)
        expect((bySite.body as ImportBatchListResponse).totals).toEqual(ZERO_TOTALS)
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('the guard', () => {
    it('both reads are behind attendance.import.run (matrix.ts:286; PD-316) — a session holding only attendance.punch.manage is 403, one holding only the code is 200', async () => {
      await seedWorld()
      const denied = await app.asStaffWith(['attendance.punch.manage'])
      const deniedList = await denied.agent.get(list())
      expect(deniedList.status, deniedList.text).toBe(403)
      const deniedDetail = await denied.agent.get(`/api/imports/${IDS.b1}`)
      expect(deniedDetail.status, deniedDetail.text).toBe(403)

      const allowed = await app.asStaffWith(['attendance.import.run'])
      const okList = await allowed.agent.get(list())
      expect(okList.status, okList.text).toBe(200)
      const okDetail = await allowed.agent.get(`/api/imports/${IDS.b1}`)
      expect(okDetail.status, okDetail.text).toBe(200)
    })
  })

  it('sanity: the fixture writes the SUBJECT of these tests and none of their OUTCOMES (ORCHESTRATION §2.5 A, «reaches the writer»)', async () => {
    // `total_row_count` and the five totals are computed by the service at read time; the
    // fixture writes `row_count`, `quarantined_count`, `status`, `warnings` and `imported_at`.
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'import_batch'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of [
      'total_row_count',
      'parsed_rows',
      'quarantined_punches',
      'batches_with_warnings',
      'failed_batches',
      'superseded_batches',
    ]) {
      expect(columns.has(derived), `${derived} must be computed, never stored`).toBe(false)
    }
    // And the two columns the order and the date bounds hang on ARE columns.
    expect(columns.has('imported_at')).toBe(true)
    expect(columns.has('warnings')).toBe(true)
  })
})
