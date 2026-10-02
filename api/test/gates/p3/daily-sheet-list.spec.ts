import {
  DAILY_SHEET_STATUSES,
  type DailySheetListRow,
  type DailySheetStatus,
  type ErrorEnvelope,
  type ListDailySheetsResponse,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedSiteGeoFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  ensureSyncDeviceClientFixture,
  seedAttendanceAdjustmentFixture,
  seedAttendanceRecordFixture,
  seedDailySheetFixture,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-T27 — `GET /api/daily-sheets?department=&site=&date=|from_date=&to_date=&status=` (T-2's
 * day sign-off row, T-9's picker, T-10's card counts; spec §4:468; `sync.ts:727-812` —
 * `listDailySheetsQuerySchema`, `DailySheetListRow`, `ListDailySheetsResponse` — are the
 * contract, «take the shape from the Zod schema, never from §4's prose», PD-159). The
 * orchestrator's falsifier, written FIRST (PD-179; the P3-T27 row in `tasks.md`).
 *
 * ## Where the red comes from
 *
 * `sync.module.ts`'s header: «`GET /sync/status`, `GET /daily-sheets`, `/{id}/print` and
 * `POST /{id}/sign` still do NOT [register] (PD-179)», and `sync.factories.ts`'s
 * `createDailySheetService()` throws `owedBy('DailySheetService', 'P3-T26/T27')`. No
 * `daily-sheets` controller exists, so every request below answers Nest's router-miss 404 in
 * the real envelope today (`Cannot GET /api/daily-sheets…`); every assertion states the
 * FUTURE 200/403/404/422.
 *
 * ## What this file is really guarding
 *
 *   1. **The creating read (PD-323 a).** NO production path created a `daily_sheet` row until
 *      this task, and T-2 disables its sign button until a row exists
 *      (`T02DailySheet.tsx:53-54`, `:467-470` posts to `/daily-sheets/${sheet.id}/sign`). The
 *      A request with `department` + `date` materialises the addressed row, even when T-2
 *      adds `site`, `page` and `limit`, as a session holding `attendance.attendance_record.manage`.
 *      A list missing either address field remains a pure read, and a `signed_sheet.read`-only reader never mints a
 *      sheet. Proved by counting the table before and after, and by the second identical
 *      request handing back the SAME id.
 *   2. **Order (PD-324):** `sheet_date DESC, site.name_ar, department.name_ar, id`. T-9
 *      auto-picks `rows[0]` for the day (`T09SignedSheet.tsx:129`), so the first sheet of a day
 *      must be deterministic. The fixture builds a second site whose `name_ar` sorts BEFORE the
 *      org site's while its id sorts after (`بوابة الجنوب` < `موقع 0001`; `STEG…` > `STE0…`),
 *      and two departments whose name order is the REVERSE of their id order (`T27LDEPA…`
 *      «مكتب الموقع» after `T27LDEPB…` «بوابة الحفر»), so an implementation ordering by id,
 *      site_id or department_id fails by name. A third department shares B's NAME with a
 *      larger id, so the final `id` tiebreak is reachable. Collation checked on the lane
 *      database (`en_US.utf8`): `أ < التعبئة < الغسيل < ب < بوابة < مكتب`.
 *   3. **The read-time numbers (PD-324), with a fixture that breaks every tie.** `headcount` =
 *      contracts of the department EFFECTIVE on the day (a contract ended on the day and one
 *      starting the day after are out; a record whose `attendance_record.department_id` names
 *      this department while its CONTRACT sits elsewhere does NOT count — F5,
 *      `grid.service.ts:176-181`); `actual.seconds` Σ `payable_seconds` on the day;
 *      `exception_count` = out_of_roster OR a non-`grace` adjustment (`grid.service.ts:529`;
 *      a grace-only adjustment must not count); `open_queue_item_count` = unresolved items of
 *      the department whose `subject_ref.entry_date` is the day (an item on another day, in
 *      another department, or resolved does not count); `signed_offline` ⇔ an `applied`
 *      `sheet_sign` receipt names the sheet. Every subset total is distinct.
 *      **Strengthened after review (P3-T27, wave 3):** every one of the four numbers is a
 *      correlated subquery over ANOTHER table (`employment_contract`, `attendance_record`,
 *      `review_queue_item`), and each of those carries its OWN `legal_entity_id` — the grid
 *      scopes every one of them (`grid.service.ts:150-165` on `ec.legal_entity_id`,
 *      `:334-356` on `ar.legal_entity_id`), and the print path of this same task does too. A
 *      subquery keyed on `ds.department_id` alone counts a contract, a record or a queue item
 *      that sits in ANOTHER entity while naming this department (nothing in the schema forbids
 *      it: no composite FK ties `employment_contract.legal_entity_id` to its department's, and
 *      `contract.repository.ts` never binds the column at all). The card would then say one
 *      headcount and the printed sheet another. Guarded by moving one contract, its record and
 *      one queue item to a second legal entity and pinning the entity-1 numbers without them.
 *      Also: a `rejected` `sheet_sign` receipt must NOT make `signed_offline` true; a
 *      `deferred` and an `escalated` item both count as unresolved; the ENDED contract's own
 *      record on the day (a row the fixture can write — it checks no effectivity) is out of
 *      `headcount`, `actual` AND `exception_count`; the untouched row columns come off the row
 *      (a `note` set by hand must come back), never hard-coded null.
 *   4. **INV-9 (`totals` over the whole filtered set)**, all four `by_status` keys always.
 *   5. **The guard is the two-code form (PD-322):** `attendance.attendance_record.manage` (T-2,
 *      `matrix.ts:1247`) OR `attendance.signed_sheet.read` (T-9, `matrix.ts:1329`). Proved by a
 *      refusal from `attendance.device_health.read` alone and a success from EACH code alone.
 *   6. **Tenancy (ORCHESTRATION §2.5 A; PD-223's rule for a LIST; PD-305's for the write):**
 *      a session in a SECOND legal entity gets an EMPTY 200 with zero totals for the pure-read
 *      shapes, and a 404 in the envelope — with NOTHING written — when its materialising read
 *      names entity 1's department.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `date` + a range and `from_date > to_date` are the schema's own `superRefine`
 *     (`sync.ts:738-767`); `page`/`limit` use the canonical paging contract; `status` is
 *     `dailySheetStatus`.
 *   · `404` for the foreign department on the creating read — `NotFoundException` through the
 *     envelope, `tenancy-probe.spec.ts:112-130`'s shape (PD-305: a write that names a row the
 *     caller cannot see is 404 and writes nothing).
 *   · Instants are `instantString`'s own form (`enums.ts:485-490`; PD-321 §2 — `Date` →
 *     `toISOString()`, never `timestamptz::text`); `sheet_date` is `yyyy-MM-dd`.
 *   · `headcount`'s population is the grid's (`grid.service.ts:159-162`; PD-313's divisor):
 *     `effective_from <= d AND (effective_to IS NULL OR effective_to > d)`.
 *   · `trace_id` present — CONVENTIONS §4, `totals.actual` is money-bearing
 *     (`ListDailySheetsResponse.trace_id`'s own doc).
 *
 * ## Boundary (PD-152)
 *
 * `daily-sheet-print.spec.ts` owns `/{id}/print`; `daily-sheet-sign.spec.ts` owns `/{id}/sign`
 * and the offline `sheet_sign`; `sync-status.spec.ts` owns `/sync/status`. This file owns the
 * LIST and the creating read, nothing else.
 *
 * ## Seeding is per `it()` (PD-147, PD-173)
 *
 * Truncation is per TEST, so every world is built inside the test that reads it, and no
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

/** `instantString`'s regex (`enums.ts:485-490`), pinned on every instant the list emits. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([.]\d+)?(Z|[+-]\d{2}:\d{2})$/
const BUSINESS_DATE = /^\d{4}-\d{2}-\d{2}$/

/** The day T-2 opens on in this file, and the neighbours the range tests need. */
const DAY = '2026-08-18'
const DAY_BEFORE = '2026-08-17'
const DAY_RANGE_START = '2026-08-16'
const DAY_OUTSIDE = '2026-08-15'
const DAY_AFTER = '2026-08-19'
const PERIOD = '2026-08'

const ZERO_BY_STATUS: Record<DailySheetStatus, number> = {
  open: 0,
  supervisor_signed: 0,
  client_signed: 0,
  locked: 0,
}

const EMPTY: ListDailySheetsResponse = {
  rows: [],
  total_row_count: 0,
  totals: { by_status: ZERO_BY_STATUS, headcount: 0, actual: { seconds: 0 }, exception_count: 0 },
}

const SITE_B_CODE = 'T27LB'
/** Sorts BEFORE the org site's `موقع 0001` (ب < م) while its id (`STEG…`) sorts after (`STE0…`). */
const SITE_B_NAME_AR = 'بوابة الجنوب'

/** Department ids in the ORDER OPPOSITE to their names: A < B < B2 by id; B (= B2) < A by name. */
const DEPT_A_ID = 'T27LDEPA00000000000000001'
const DEPT_B_ID = 'T27LDEPB00000000000000001'
const DEPT_B2_ID = 'T27LDEPB00000000000000002'
const DEPT_C_ID = 'T27LDEPC00000000000000001'
const DEPT_A_NAME = 'مكتب الموقع'
const DEPT_B_NAME = 'بوابة الحفر'
const DEPT_C_NAME = 'المستودع'

async function countSheets(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: string }>('SELECT count(*)::text AS n FROM daily_sheet')
  return Number(rows[0]?.n ?? '0')
}

async function insertDepartment(id: string, siteId: string, nameAr: string): Promise<void> {
  await ownerPool().query(
    `INSERT INTO department (id, site_id, code, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, $4, '2026-01-01'::date, 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    // `department_no_overlap` (0101:152-156) excludes on (site_id, code, open range): the code is
    // the whole id, so four departments on one site never collide.
    [id, siteId, `T27L-${id}`, nameAr],
  )
}

type OrderWorld = { org: OrgFixture; siteB: string; siteANameAr: string }

/** Two sites, four departments — the ORDER world (guard 2). No contracts, no records. */
async function seedOrderWorld(): Promise<OrderWorld> {
  const org = await seedOrgFixture()
  const siteB = await seedSiteGeoFixture({ code: SITE_B_CODE, clientId: org.clientId, nameAr: SITE_B_NAME_AR })
  const { rows } = await ownerPool().query<{ name_ar: string }>('SELECT name_ar FROM site WHERE id = $1', [org.siteId])
  const siteANameAr = rows[0]?.name_ar
  if (!siteANameAr) throw new Error('seedOrderWorld: the org site has no name_ar')
  await insertDepartment(DEPT_A_ID, org.siteId, DEPT_A_NAME)
  await insertDepartment(DEPT_B_ID, org.siteId, DEPT_B_NAME)
  await insertDepartment(DEPT_B2_ID, org.siteId, DEPT_B_NAME)
  await insertDepartment(DEPT_C_ID, siteB.id, DEPT_C_NAME)
  return { org, siteB: siteB.id, siteANameAr }
}

/**
 * The seven sheets of the order world, by (department, date, status):
 *
 *   DAY:        C (site B) open · B supervisor_signed · B2 open · A open
 *   DAY_BEFORE: A locked
 *   RANGE_START: B client_signed
 *   OUTSIDE:    A open
 *
 * PD-324's order for `?from_date=2026-08-16` (everything but OUTSIDE): DAY first (site B's C,
 * then site A's B and B2 — same name, id tiebreak — then A), then DAY_BEFORE's A, then
 * RANGE_START's B. Derived by hand; the id tiebreak between B's and B2's sheets is read off the
 * seeded ids inside the test, never sorted by the code under test.
 */
async function seedOrderSheets(world: OrderWorld): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const seed = async (key: string, departmentId: string, siteId: string, sheetDate: string, status: DailySheetStatus) => {
    const sheet = await seedDailySheetFixture({ departmentId, siteId, sheetDate, status })
    ids.set(key, sheet.id)
  }
  await seed('C@DAY', DEPT_C_ID, world.siteB, DAY, 'open')
  await seed('B@DAY', DEPT_B_ID, world.org.siteId, DAY, 'supervisor_signed')
  await seed('B2@DAY', DEPT_B2_ID, world.org.siteId, DAY, 'open')
  await seed('A@DAY', DEPT_A_ID, world.org.siteId, DAY, 'open')
  await seed('A@BEFORE', DEPT_A_ID, world.org.siteId, DAY_BEFORE, 'locked')
  await seed('B@START', DEPT_B_ID, world.org.siteId, DAY_RANGE_START, 'client_signed')
  await seed('A@OUTSIDE', DEPT_A_ID, world.org.siteId, DAY_OUTSIDE, 'open')
  // THE ID ORDER OPPOSES THE NAME ORDER on DAY in site A (kill pass, P3-T27): the fixture's
  // digest ids happened to sort «بوابة الحفر» before «مكتب الموقع» on their own, so an
  // implementation that DROPPED `department_name_ar` from the ORDER BY and fell through to
  // `id` stayed green (NOT KILLED in the first pass). A's sheet id is now pinned to sort
  // FIRST among the three, B's and B2's after it in that order — so only the name key puts
  // A last. `daily_sheet.id` has no dependent row here (no receipt names these sheets).
  const pin = async (key: string, id: string) => {
    await ownerPool().query('UPDATE daily_sheet SET id = $2 WHERE id = $1', [ids.get(key), id])
    ids.set(key, id)
  }
  await pin('A@DAY', 'T27LSHEET0A000000000000001')
  await pin('B@DAY', 'T27LSHEET0B000000000000001')
  await pin('B2@DAY', 'T27LSHEET0B000000000000002')
  return ids
}

function idsOf(body: ListDailySheetsResponse): string[] {
  return body.rows.map((row) => row.id)
}

type NumbersWorld = {
  org: OrgFixture
  /** The department under test — the org's open one («التعبئة»). */
  departmentId: string
  /** The org's second department, where the F5 contract really sits. */
  otherDepartmentId: string
  sheetId: string
  otherSheetId: string
  personOneId: string
}

/**
 * THE NUMBERS WORLD (guard 3) — department D on DAY:
 *
 *   c1  P1, rostered 8 h · record 28 800 s, ONE `grace` adjustment (28 800 → 28 800)  → counts
 *       in headcount and actual, NOT an exception
 *   c2  P2, rostered 8 h · record 36 000 s, ONE `correction` adjustment (36 000 → 36 000) → an
 *       exception
 *   c3  P1's SECOND contract, NO roster · record → `out_of_roster = true` by 0301's trigger,
 *       payable withheld (0 s, PD-137)                                                   → an
 *       exception, headcount 3 for two men
 *   cEnded   effective_to = DAY  → NOT effective on DAY (half-open)                    → out
 *   cFuture  effective_from = DAY_AFTER                                               → out
 *   cB   a contract in the org's OTHER department, record 10 000 s on DAY whose
 *        `attendance_record.department_id` is D (the denormalised copy F5 warns about) → out
 *        of D, IN the other department's sheet
 *   c1 also has a record on DAY_BEFORE (7 200 s) — another day, out.
 *
 *   Queue: over_16h_person_day {P1, DAY} in D open → counts; {P2, DAY} in D RESOLVED → out;
 *   {P1, DAY_BEFORE} in D open → out; {P1, DAY} in the OTHER department open → out.
 *
 *   Sheets: (D, DAY) supervisor_signed, named by an APPLIED `sheet_sign` receipt →
 *   `signed_offline: true`; (other, DAY) open, no receipt → false.
 *
 * Closed form for `?date=DAY` (both sheets):
 *   D:      headcount 3 · actual 64 800 · exception_count 2 · open_queue_item_count 1
 *   other:  headcount 1 · actual 10 000 · exception_count 0 · open_queue_item_count 1
 *   totals: headcount 4 · actual 74 800 · exception_count 2 · by_status {open 1, supervisor_signed 1}
 * Every subset sum is distinct (28 800, 36 000, 0, 10 000, 7 200 — no two subsets agree).
 */
async function seedNumbersWorld(): Promise<NumbersWorld> {
  const org = await seedOrgFixture()
  const departmentId = org.openDepartmentId
  // The org's second department is CLOSED on 2026-03-01 (`DEPARTMENT_CLOSED_ON`) — a closed
  // department is a dated entity, not a deleted one, and a sheet on it is still a sheet; but
  // the F5 contract needs a department that is plainly not D, and nothing more.
  const otherDepartmentId = org.closedDepartmentId

  const c1 = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId })
  const c2 = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId })
  // `employment_contract_no_same_post_overlap` (0103:178-183) forbids one man holding the SAME
  // post twice at once — c3 is P1's second contract under the catalogue's SECOND job title.
  const c3 = await seedContractFixture({
    n: 3,
    siteId: org.siteId,
    departmentId,
    personId: c1.personId,
    jobTitleId: fixtureId('JBTT', 2),
  })
  await seedContractFixture({ n: 4, siteId: org.siteId, departmentId, effectiveTo: DAY })
  await seedContractFixture({ n: 5, siteId: org.siteId, departmentId, effectiveFrom: DAY_AFTER })
  const cB = await seedContractFixture({ n: 6, siteId: org.siteId, departmentId: otherDepartmentId })

  // c1 and c2 rostered for the month; c3 deliberately NOT (its record lands out of roster).
  await seedRosterCoverFixture({ contractIds: [c1.id, c2.id, cB.id], period: PERIOD, hours: 8 })

  const r1 = await seedAttendanceRecordFixture({
    employmentContractId: c1.id,
    departmentId,
    entryDate: DAY,
    deviceSeconds: 28_800,
    payableSeconds: 28_800,
  })
  await seedAttendanceAdjustmentFixture({ attendanceRecordId: r1.id, kind: 'grace', fromSeconds: 28_800, toSeconds: 28_800 })
  const r2 = await seedAttendanceRecordFixture({
    employmentContractId: c2.id,
    departmentId,
    entryDate: DAY,
    deviceSeconds: 36_000,
    payableSeconds: 36_000,
  })
  await seedAttendanceAdjustmentFixture({
    attendanceRecordId: r2.id,
    kind: 'correction',
    fromSeconds: 36_000,
    toSeconds: 36_000,
  })
  const r3 = await seedAttendanceRecordFixture({
    employmentContractId: c3.id,
    departmentId,
    entryDate: DAY,
    deviceSeconds: 14_400,
    payableSeconds: 0,
  })
  // Precondition of the exception branch, verified rather than hoped: c3's record IS out of
  // roster (no cover was seeded for it), or the `exception_count` pin below could not fail.
  const { rows: oorRows } = await ownerPool().query<{ out_of_roster: boolean; payable_seconds: number }>(
    'SELECT out_of_roster, payable_seconds FROM attendance_record WHERE id = $1',
    [r3.id],
  )
  if (oorRows[0]?.out_of_roster !== true) {
    throw new Error('seedNumbersWorld: c3 was expected out of roster (no cover seeded) — fixture error, not a red test')
  }
  if (oorRows[0]?.payable_seconds !== 0) {
    throw new Error('seedNumbersWorld: an unaccepted out-of-roster record keeps 0 payable (PD-137)')
  }
  // F5: the CONTRACT is in the other department; the record's denormalised copy says D.
  await seedAttendanceRecordFixture({
    employmentContractId: cB.id,
    departmentId,
    entryDate: DAY,
    deviceSeconds: 10_000,
    payableSeconds: 10_000,
  })
  // Another day, out.
  await seedAttendanceRecordFixture({
    employmentContractId: c1.id,
    departmentId,
    entryDate: DAY_BEFORE,
    deviceSeconds: 7_200,
    payableSeconds: 7_200,
  })

  // The queue items — one counts, three are the negative controls.
  await seedReviewQueueItemFixture({
    kind: 'over_16h_person_day',
    subjectRef: { person_id: c1.personId, entry_date: DAY },
    siteId: org.siteId,
    departmentId,
    personId: c1.personId,
  })
  await seedReviewQueueItemFixture({
    kind: 'over_16h_person_day',
    subjectRef: { person_id: c2.personId, entry_date: DAY },
    siteId: org.siteId,
    departmentId,
    personId: c2.personId,
    status: 'resolved',
  })
  await seedReviewQueueItemFixture({
    kind: 'over_16h_person_day',
    subjectRef: { person_id: c1.personId, entry_date: DAY_BEFORE },
    siteId: org.siteId,
    departmentId,
    personId: c1.personId,
  })
  await seedReviewQueueItemFixture({
    kind: 'over_16h_person_day',
    subjectRef: { person_id: cB.personId, entry_date: DAY },
    siteId: org.siteId,
    departmentId: otherDepartmentId,
    personId: cB.personId,
  })

  const sheet = await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY, status: 'supervisor_signed' })
  const otherSheet = await seedDailySheetFixture({ departmentId: otherDepartmentId, siteId: org.siteId, sheetDate: DAY })

  // The SUBJECT of `signed_offline`: an applied `sheet_sign` receipt naming the sheet
  // (0305:170-207; `sync_outbox_receipt_target_matches_kind` wants `attendance_record_id`
  // NULL). No fixture writes receipts — the replay does — so the raw row is written here.
  const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId, departmentId })
  await ownerPool().query(
    `INSERT INTO sync_outbox_receipt
       (idempotency_key, device_client_id, command_kind, applied_at, result, daily_sheet_id, captured_at)
     VALUES ('p3-t27-list-sheet-sign-applied-1', $1, 'sheet_sign', now(), 'applied', $2, $3::timestamptz)`,
    [device.id, sheet.id, `${DAY}T18:05:00+03:00`],
  )

  return { org, departmentId, otherDepartmentId, sheetId: sheet.id, otherSheetId: otherSheet.id, personOneId: c1.personId }
}

describe('GET /api/daily-sheets — P3-T27 (PD-179; sync.ts:727-812; PD-322, PD-323, PD-324)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the creating read (PD-323 a) — T-2\'s department-day address materialises the row; unaddressed lists do not', () => {
    it('`?department=&date=` as a manage session with NO row → 200 with one OPEN row, the table gains exactly one row, and the same request again answers the SAME id', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      expect(await countSheets()).toBe(0)

      const { agent } = await app.asStaff()
      const first = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(first, [200])
      const body = first.body as ListDailySheetsResponse
      expect(body.total_row_count).toBe(1)
      expect(body.rows).toHaveLength(1)
      const row = body.rows[0] as DailySheetListRow
      expect(row.status).toBe('open')
      expect(row.department_id).toBe(departmentId)
      expect(row.site_id, 'site_id is copied from the department row').toBe(org.siteId)
      expect(row.sheet_date).toBe(DAY)
      expect(row.supervisor_signed_by).toBeNull()
      expect(row.supervisor_signed_at).toBeNull()
      expect(row.template_id, 'no daily_sheet_template table in any phase (carried-forward 39)').toBeNull()
      expect(row.headcount).toBe(0)
      expect(row.actual).toEqual({ seconds: 0 })
      expect(row.exception_count).toBe(0)
      expect(row.open_queue_item_count).toBe(0)
      expect(row.signed_offline).toBe(false)
      expect(row.created_at).toMatch(INSTANT)
      expect(row.updated_at).toMatch(INSTANT)
      expect(body.totals).toEqual({
        by_status: { ...ZERO_BY_STATUS, open: 1 },
        headcount: 0,
        actual: { seconds: 0 },
        exception_count: 0,
      })
      expect(typeof body.trace_id, 'CONVENTIONS §4 — totals.actual is money-bearing').toBe('string')

      // The table, not the response, is the evidence that a row was CREATED.
      expect(await countSheets()).toBe(1)
      const { rows: stored } = await ownerPool().query<{ id: string; status: string; site_id: string }>(
        'SELECT id, status, site_id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
        [departmentId, DAY],
      )
      expect(stored).toEqual([{ id: row.id, status: 'open', site_id: org.siteId }])

      const second = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(second, [200])
      expect(idsOf(second.body as ListDailySheetsResponse), 'ON CONFLICT (department_id, sheet_date) DO NOTHING — one row per pair').toEqual([row.id])
      expect(await countSheets()).toBe(1)
    })

    it('T-2 screen filters still materialise the addressed department-day (`site`, `page`, and `limit` do not change the address)', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const { agent } = await app.asStaff()

      const response = await agent.get(
        `/api/daily-sheets?department=${departmentId}&date=${DAY}&site=${org.siteId}&page=1&limit=50`,
      )
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse
      expect(body.rows).toHaveLength(1)
      expect(body.rows[0]).toMatchObject({ department_id: departmentId, site_id: org.siteId, sheet_date: DAY, status: 'open' })
      expect(await countSheets()).toBe(1)

      const again = await agent.get(
        `/api/daily-sheets?department=${departmentId}&date=${DAY}&site=${org.siteId}&page=1&limit=50`,
      )
      expect((again.body as ListDailySheetsResponse).rows.map((row) => row.id)).toEqual(body.rows.map((row) => row.id))
      expect(await countSheets()).toBe(1)
    })

    it('the ordinary T-2 request prepares an attendance day once across concurrent opens and returns the same id on repeat', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const contract = await seedContractFixture({ siteId: org.siteId, departmentId })
      await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId,
        entryDate: DAY,
        deviceSeconds: 28_800,
        payableSeconds: 28_800,
      })
      const { agent } = await app.asStaff()
      const path = `/api/daily-sheets?department=${departmentId}&date=${DAY}&site=${org.siteId}&page=1&limit=50`

      expect(await countSheets(), 'attendance exists, but T-2 has not prepared its sheet yet').toBe(0)
      const [first, second] = await Promise.all([agent.get(path), agent.get(path)])
      assertSanity(first, [200])
      assertSanity(second, [200])
      const firstBody = first.body as ListDailySheetsResponse
      const secondBody = second.body as ListDailySheetsResponse
      expect(firstBody.rows).toHaveLength(1)
      expect(secondBody.rows).toHaveLength(1)
      const prepared = firstBody.rows[0] as DailySheetListRow
      expect(secondBody.rows[0]?.id, 'concurrent screen opens resolve the unique department-day row').toBe(prepared.id)
      expect(prepared).toMatchObject({
        department_id: departmentId,
        site_id: org.siteId,
        sheet_date: DAY,
        status: 'open',
        headcount: 1,
        actual: { seconds: 28_800 },
      })
      expect(await countSheets(), 'ON CONFLICT keeps concurrent requests at one row').toBe(1)

      const repeated = await agent.get(path)
      assertSanity(repeated, [200])
      expect((repeated.body as ListDailySheetsResponse).rows.map((row) => row.id)).toEqual([prepared.id])
      expect(await countSheets()).toBe(1)
    })

    it('every shape without BOTH department and date is a pure read: site/date, a range, department/from_date and date alone write NOTHING', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const { agent } = await app.asStaff()

      const shapes = [
        `site=${org.siteId}&date=${DAY}`,
        `department=${departmentId}&from_date=${DAY_RANGE_START}&to_date=${DAY}`,
        `department=${departmentId}&from_date=${DAY}`,
        `date=${DAY}`,
      ]
      for (const query of shapes) {
        const response = await agent.get(`/api/daily-sheets?${query}`)
        assertSanity(response, [200])
        const body = response.body as ListDailySheetsResponse
        expect(body.rows, query).toEqual([])
        expect(body.total_row_count, query).toBe(0)
        expect(body.totals, query).toEqual(EMPTY.totals)
        expect(await countSheets(), `${query} must not materialise a sheet`).toBe(0)
      }
    })

    it('a `signed_sheet.read`-ONLY session (T-9\'s code) asking T-2\'s shape gets the pure read — empty, zero totals, nothing written — and, once a row exists, that row', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const contract = await seedContractFixture({ siteId: org.siteId, departmentId })
      await seedAttendanceRecordFixture({
        employmentContractId: contract.id,
        departmentId,
        entryDate: DAY,
        deviceSeconds: 28_800,
        payableSeconds: 28_800,
      })
      const reader = await app.asStaffWith(['attendance.signed_sheet.read'])
      const path = `/api/daily-sheets?department=${departmentId}&date=${DAY}&site=${org.siteId}&page=1&limit=50`

      const before = await reader.agent.get(path)
      assertSanity(before, [200])
      expect((before.body as ListDailySheetsResponse).rows).toEqual([])
      expect((before.body as ListDailySheetsResponse).totals).toEqual(EMPTY.totals)
      expect(await countSheets(), 'a reader must not mint sheets (PD-323 a)').toBe(0)

      const seeded = await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })
      const after = await reader.agent.get(path)
      assertSanity(after, [200])
      expect(idsOf(after.body as ListDailySheetsResponse)).toEqual([seeded.id])
      expect(await countSheets()).toBe(1)
    })
  })

  describe('order and filters (PD-324)', () => {
    it('`?from_date=` alone lists the six sheets from that day on, ordered sheet_date DESC, site_name_ar, department_name_ar, id', async () => {
      const world = await seedOrderWorld()
      const ids = await seedOrderSheets(world)
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?from_date=${DAY_RANGE_START}`)
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse

      // B and B2 share a NAME on DAY in site A: the last key, `id`, decides — read off the
      // seeded ids, never off the response.
      const [bFirst, bSecond] = [ids.get('B@DAY') ?? '', ids.get('B2@DAY') ?? ''].toSorted()
      expect(idsOf(body)).toEqual([
        ids.get('C@DAY'), // DAY · site B «بوابة الجنوب» sorts before «موقع 0001»
        bFirst, // DAY · site A · «بوابة الحفر» (B / B2 — id tiebreak)
        bSecond,
        ids.get('A@DAY'), // DAY · site A · «مكتب الموقع»
        ids.get('A@BEFORE'), // DAY_BEFORE
        ids.get('B@START'), // DAY_RANGE_START
      ])
      expect(body.total_row_count).toBe(6)
      expect(body.totals.by_status).toEqual({ open: 3, supervisor_signed: 1, client_signed: 1, locked: 1 })
      const names = body.rows.map((row) => [row.site_name_ar, row.department_name_ar])
      expect(names[0]).toEqual([SITE_B_NAME_AR, DEPT_C_NAME])
      expect(names[1]).toEqual([world.siteANameAr, DEPT_B_NAME])
      expect(names[3]).toEqual([world.siteANameAr, DEPT_A_NAME])
      for (const row of body.rows) {
        expect(row.sheet_date).toMatch(BUSINESS_DATE)
        expect(row.created_at).toMatch(INSTANT)
        expect(row.updated_at).toMatch(INSTANT)
        if (row.supervisor_signed_at !== null) expect(row.supervisor_signed_at).toMatch(INSTANT)
        if (row.client_signed_at !== null) expect(row.client_signed_at).toMatch(INSTANT)
      }
      const signed = body.rows.find((row) => row.id === ids.get('B@DAY'))
      expect(signed?.supervisor_signed_at, 'the fixture writes 18:00 Asia/Amman on the sheet date').not.toBeNull()
      expect(new Date(signed?.supervisor_signed_at ?? '').toISOString()).toBe(new Date(`${DAY}T18:00:00+03:00`).toISOString())
    })

    it('the range is INCLUSIVE on both ends — `?from_date=16&to_date=17` lists the two boundary sheets and neither neighbour', async () => {
      const world = await seedOrderWorld()
      const ids = await seedOrderSheets(world)
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?from_date=${DAY_RANGE_START}&to_date=${DAY_BEFORE}`)
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse
      expect(idsOf(body)).toEqual([ids.get('A@BEFORE'), ids.get('B@START')])
      expect(body.total_row_count).toBe(2)
      expect(body.totals.by_status).toEqual({ open: 0, supervisor_signed: 0, client_signed: 1, locked: 1 })
    })

    it('`?to_date=` alone, `?date=` alone, `?status=`, `?site=` and `?department=` each narrow rows AND totals', async () => {
      const world = await seedOrderWorld()
      const ids = await seedOrderSheets(world)
      const { agent } = await app.asStaff()

      const toOnly = await agent.get(`/api/daily-sheets?to_date=${DAY_OUTSIDE}`)
      assertSanity(toOnly, [200])
      expect(idsOf(toOnly.body as ListDailySheetsResponse)).toEqual([ids.get('A@OUTSIDE')])

      const day = await agent.get(`/api/daily-sheets?date=${DAY}`)
      assertSanity(day, [200])
      const dayBody = day.body as ListDailySheetsResponse
      expect(dayBody.total_row_count).toBe(4)
      expect(dayBody.totals.by_status).toEqual({ open: 3, supervisor_signed: 1, client_signed: 0, locked: 0 })

      await expectPagedList(agent, '/api/daily-sheets', {
        query: { date: DAY },
        limit: 2,
        orderKey: 'id',
        totalsKeys: ['by_status', 'headcount', 'actual', 'exception_count'],
      })

      const firstPage = await agent.get(`/api/daily-sheets?date=${DAY}&page=1&limit=2`)
      assertSanity(firstPage, [200])
      expect((firstPage.body as ListDailySheetsResponse).rows).toHaveLength(2)
      expect((firstPage.body as ListDailySheetsResponse).total_row_count).toBe(4)
      expect((firstPage.body as ListDailySheetsResponse).totals.by_status).toEqual(dayBody.totals.by_status)

      const open = await agent.get(`/api/daily-sheets?date=${DAY}&status=open`)
      assertSanity(open, [200])
      const openBody = open.body as ListDailySheetsResponse
      // `B@DAY` is supervisor_signed, so only B2's open sheet remains of the pair.
      expect(idsOf(openBody)).toEqual([ids.get('C@DAY'), ids.get('B2@DAY'), ids.get('A@DAY')])
      expect(openBody.totals.by_status).toEqual({ open: 3, supervisor_signed: 0, client_signed: 0, locked: 0 })

      const siteB = await agent.get(`/api/daily-sheets?site=${world.siteB}&from_date=${DAY_OUTSIDE}`)
      assertSanity(siteB, [200])
      expect(idsOf(siteB.body as ListDailySheetsResponse)).toEqual([ids.get('C@DAY')])
      expect((siteB.body as ListDailySheetsResponse).totals.by_status).toEqual({ ...ZERO_BY_STATUS, open: 1 })

      const deptA = await agent.get(`/api/daily-sheets?department=${DEPT_A_ID}&from_date=${DAY_OUTSIDE}&to_date=${DAY}`)
      assertSanity(deptA, [200])
      expect(idsOf(deptA.body as ListDailySheetsResponse)).toEqual([ids.get('A@DAY'), ids.get('A@BEFORE'), ids.get('A@OUTSIDE')])
      expect((deptA.body as ListDailySheetsResponse).totals.by_status).toEqual({ open: 2, supervisor_signed: 0, client_signed: 0, locked: 1 })
    })

    it('`?client=` keeps only sheets whose site belongs to that client', async () => {
      const clientOrg = await seedOrgFixture({ n: 1 })
      const otherOrg = await seedOrgFixture({ n: 2 })
      const clientSheet = await seedDailySheetFixture({
        departmentId: clientOrg.openDepartmentId,
        siteId: clientOrg.siteId,
        sheetDate: DAY,
        status: 'client_signed',
      })
      await seedDailySheetFixture({
        departmentId: otherOrg.openDepartmentId,
        siteId: otherOrg.siteId,
        sheetDate: DAY,
        status: 'open',
      })
      const { agent } = await app.asStaff()

      const response = await agent.get(`/api/daily-sheets?client=${clientOrg.clientId}&from_date=${DAY}`)
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse
      expect(idsOf(body)).toEqual([clientSheet.id])
      expect(body.total_row_count).toBe(1)
      expect(body.totals.by_status).toEqual({ open: 0, supervisor_signed: 0, client_signed: 1, locked: 0 })
    })

    it('bad date/range/status filters are 422 ValidationFailed (sync.ts:738-767; strictObject; dailySheetStatus)', async () => {
      const world = await seedOrderWorld()
      await seedOrderSheets(world)
      const { agent } = await app.asStaff()
      const queries = [
        `department=${DEPT_A_ID}&date=${DAY}&from_date=${DAY_BEFORE}`,
        `date=${DAY}&to_date=${DAY}`,
        `from_date=${DAY}&to_date=${DAY_BEFORE}`,
        `date=${DAY}&status=bogus`,
        `date=2026-13-45`,
        `department=&date=${DAY}`,
      ]
      for (const query of queries) {
        const response = await agent.get(`/api/daily-sheets?${query}`)
        assertSanity(response, [422])
        expect((response.body as ErrorEnvelope).code, query).toBe('ValidationFailed')
      }
      expect(await countSheets(), 'a refused request materialises nothing').toBe(7)
    })
  })

  describe('the read-time numbers (PD-324) — every value the card shows is the route\'s, none is stored', () => {
    it('`?date=` over the two sheets: headcount by EFFECTIVE contract, Σ payable, exceptions (out_of_roster OR non-grace adjustment), unresolved same-day queue items, signed_offline from the receipt — and INV-9 totals over both', async () => {
      const world = await seedNumbersWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?date=${DAY}`)
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse

      expect(body.total_row_count).toBe(2)
      const byId = new Map(body.rows.map((row) => [row.id, row]))
      const d = byId.get(world.sheetId)
      const other = byId.get(world.otherSheetId)
      if (!d || !other) throw new Error(`expected both sheets in the answer, got ${idsOf(body).join(', ')}`)

      expect(d.headcount, 'c1, c2, c3 — not the ended, the future, or the F5 contract').toBe(3)
      expect(d.actual, '28 800 + 36 000 + 0 (out of roster, withheld)').toEqual({ seconds: 64_800 })
      expect(d.exception_count, 'c2 (correction) and c3 (out_of_roster); c1\'s grace does not count').toBe(2)
      expect(d.open_queue_item_count, 'one open over_16h item on the day in D; resolved / other day / other department do not count').toBe(1)
      expect(d.signed_offline, 'an applied sheet_sign receipt names this sheet').toBe(true)
      expect(d.status).toBe('supervisor_signed')
      expect(d.supervisor_signed_at).toMatch(INSTANT)
      expect(d.department_name_ar).toBe('التعبئة')

      expect(other.headcount, 'the F5 contract sits HERE').toBe(1)
      expect(other.actual).toEqual({ seconds: 10_000 })
      expect(other.exception_count).toBe(0)
      expect(other.open_queue_item_count).toBe(1)
      expect(other.signed_offline).toBe(false)
      expect(other.department_name_ar).toBe('الغسيل')

      expect(body.totals).toEqual({
        by_status: { open: 1, supervisor_signed: 1, client_signed: 0, locked: 0 },
        headcount: 4,
        actual: { seconds: 74_800 },
        exception_count: 2,
      })
      expect(Object.keys(body.totals.by_status).toSorted()).toEqual([...DAILY_SHEET_STATUSES].toSorted())
      expect(typeof body.trace_id).toBe('string')
      expect(await countSheets(), '`?date=` alone is a pure read').toBe(2)
    })

    it('`?department=&date=` on D alone: the same numbers for that one row, totals equal to the row, and the row set does not grow', async () => {
      const world = await seedNumbersWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?department=${world.departmentId}&date=${DAY}`)
      assertSanity(response, [200])
      const body = response.body as ListDailySheetsResponse
      expect(idsOf(body)).toEqual([world.sheetId])
      const row = body.rows[0] as DailySheetListRow
      expect([row.headcount, row.actual.seconds, row.exception_count, row.open_queue_item_count, row.signed_offline]).toEqual([
        3, 64_800, 2, 1, true,
      ])
      expect(body.totals).toEqual({
        by_status: { open: 0, supervisor_signed: 1, client_signed: 0, locked: 0 },
        headcount: 3,
        actual: { seconds: 64_800 },
        exception_count: 2,
      })
      expect(await countSheets(), 'the row existed — nothing is minted').toBe(2)
    })
  })

  describe('the guard (PD-322: attendance.attendance_record.manage OR attendance.signed_sheet.read)', () => {
    it('device_health.read alone is 403; attendance_record.manage alone is 200; signed_sheet.read alone is 200', async () => {
      const org = await seedOrgFixture()
      await seedDailySheetFixture({ departmentId: org.openDepartmentId, siteId: org.siteId, sheetDate: DAY })

      const denied = await app.asStaffWith(['attendance.device_health.read'])
      const refused = await denied.agent.get(`/api/daily-sheets?date=${DAY}`)
      expect(refused.status, refused.text).toBe(403)

      const supervisor = await app.asStaffWith(['attendance.attendance_record.manage'])
      const okSupervisor = await supervisor.agent.get(`/api/daily-sheets?date=${DAY}`)
      expect(okSupervisor.status, okSupervisor.text).toBe(200)
      expect((okSupervisor.body as ListDailySheetsResponse).total_row_count).toBe(1)

      const reader = await app.asStaffWith(['attendance.signed_sheet.read'])
      const okReader = await reader.agent.get(`/api/daily-sheets?date=${DAY}`)
      expect(okReader.status, okReader.text).toBe(200)
      expect((okReader.body as ListDailySheetsResponse).total_row_count).toBe(1)
    })
  })

  describe('tenancy (ORCHESTRATION §2.5 A — a LIST answers a foreign caller with nothing; the creating read answers 404 and writes nothing)', () => {
    it('a caller in a SECOND legal entity sees an empty list with zero totals for the pure reads, and a 404 in the envelope — no row written — when its `?department=&date=` names entity 1\'s department', async () => {
      let second: SecondLegalEntity | null = null
      try {
        second = await seedSecondLegalEntity()
        const org = await seedOrgFixture()
        const departmentId = org.openDepartmentId
        await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY, status: 'supervisor_signed' })

        // POSITIVE CONTROL FIRST: the owning entity sees its sheet on every shape probed below.
        const own = await app.asStaff()
        for (const query of [`date=${DAY}`, `site=${org.siteId}&date=${DAY}`, `department=${departmentId}&date=${DAY}`]) {
          const control = await own.agent.get(`/api/daily-sheets?${query}`)
          assertSanity(control, [200])
          expect((control.body as ListDailySheetsResponse).total_row_count, `control ${query}`).toBe(1)
        }

        const foreign = await app.asStaffOf(second.id)
        for (const query of [`date=${DAY}`, `site=${org.siteId}&date=${DAY}`, `from_date=${DAY_OUTSIDE}&to_date=${DAY_AFTER}`]) {
          const probe = await foreign.agent.get(`/api/daily-sheets?${query}`)
          assertSanity(probe, [200])
          const body = probe.body as ListDailySheetsResponse
          expect(body.rows, query).toEqual([])
          expect(body.total_row_count, query).toBe(0)
          expect(body.totals, query).toEqual(EMPTY.totals)
        }

        // The creating read naming a department the caller cannot see: 404, the envelope, and
        // the table untouched — PD-305's shape (a write that names a foreign row), never an
        // empty 200 that minted a sheet in the wrong entity and never a 403 that leaks it.
        const before = await countSheets()
        const created = await foreign.agent.get(
          `/api/daily-sheets?department=${departmentId}&date=${DAY_BEFORE}&site=${org.siteId}&page=1&limit=50`,
        )
        expect(created.status, `never 403 (PD-164) — got ${created.status} (${created.text})`).not.toBe(403)
        expect(created.status, `a foreign department is one that does not exist — got ${created.status} (${created.text})`).toBe(404)
        const envelope = created.body as ErrorEnvelope
        expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
        expect(envelope.code, 'error-envelope.filter.ts:53 — a scoped miss, not the router-miss').toBe('NotFoundException')
        expect(envelope.message_en).not.toMatch(/^Cannot GET/)
        expect(await countSheets(), 'nothing written for the foreign request').toBe(before)

        // And an UNKNOWN department id from the owning entity reads exactly the same way.
        const unknown = await own.agent.get(`/api/daily-sheets?department=T27LNOSUCHDEPT0000000001&date=${DAY_BEFORE}`)
        expect(unknown.status, unknown.text).toBe(404)
        expect((unknown.body as ErrorEnvelope).code).toBe('NotFoundException')
        expect(await countSheets()).toBe(before)
      } finally {
        await second?.cleanup()
      }
    })
  })

  describe('strengthened after review — the survivors the three reviewers named (P3-T27 wave 3)', () => {
    it('the four read-time numbers are ENTITY-SCOPED on their own tables: a contract, its record and a queue item moved to a second legal entity vanish from entity 1\'s card (grid.service.ts:150-165, :334-356)', async () => {
      let second: SecondLegalEntity | null = null
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const c1 = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId })
      const c2 = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId })
      await seedRosterCoverFixture({ contractIds: [c1.id, c2.id], period: PERIOD, hours: 8 })
      await seedAttendanceRecordFixture({ employmentContractId: c1.id, departmentId, entryDate: DAY, deviceSeconds: 28_800, payableSeconds: 28_800 })
      const r2 = await seedAttendanceRecordFixture({ employmentContractId: c2.id, departmentId, entryDate: DAY, deviceSeconds: 10_000, payableSeconds: 10_000 })
      // c2's record is an EXCEPTION (a correction) and c2's man has an open item on the day —
      // so `exception_count` and `open_queue_item_count` both move when c2 leaves the entity.
      await seedAttendanceAdjustmentFixture({ attendanceRecordId: r2.id, kind: 'correction', fromSeconds: 10_000, toSeconds: 10_000 })
      const stayingItem = await seedReviewQueueItemFixture({
        kind: 'over_16h_person_day',
        subjectRef: { person_id: c1.personId, entry_date: DAY },
        siteId: org.siteId,
        departmentId,
        personId: c1.personId,
      })
      const movingItem = await seedReviewQueueItemFixture({
        kind: 'over_16h_person_day',
        subjectRef: { person_id: c2.personId, entry_date: DAY },
        siteId: org.siteId,
        departmentId,
        personId: c2.personId,
      })
      await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })
      const { agent } = await app.asStaff()

      // POSITIVE CONTROL: with everything in entity 1 the card counts both men.
      const control = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(control, [200])
      const controlRow = (control.body as ListDailySheetsResponse).rows[0] as DailySheetListRow
      expect([controlRow.headcount, controlRow.actual.seconds, controlRow.exception_count, controlRow.open_queue_item_count]).toEqual([2, 38_800, 1, 2])

      try {
        second = await seedSecondLegalEntity()
        // The subject rows move — the department they NAME stays in entity 1. The schema
        // permits exactly this (no composite FK on the department's entity), and the tenancy
        // fixture's own idiom is the same UPDATE (`support/app.ts`, `asStaffOf`).
        await ownerPool().query('UPDATE employment_contract SET legal_entity_id = $2 WHERE id = $1', [c2.id, second.id])
        await ownerPool().query('UPDATE attendance_record SET legal_entity_id = $2 WHERE id = $1', [r2.id, second.id])
        await ownerPool().query('UPDATE review_queue_item SET legal_entity_id = $2 WHERE id = $1', [movingItem.id, second.id])

        const response = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
        assertSanity(response, [200])
        const body = response.body as ListDailySheetsResponse
        const row = body.rows[0] as DailySheetListRow
        expect(row.headcount, 'c2 now sits in another entity — the grid would not list it, the card must not count it').toBe(1)
        expect(row.actual, 'only c1\'s 28 800 — never the foreign record\'s 10 000').toEqual({ seconds: 28_800 })
        expect(row.exception_count, 'the correction is the foreign record\'s').toBe(0)
        expect(row.open_queue_item_count, `${stayingItem.id} stays; ${movingItem.id} left`).toBe(1)
        expect(body.totals).toEqual({
          by_status: { ...ZERO_BY_STATUS, open: 1 },
          headcount: 1,
          actual: { seconds: 28_800 },
          exception_count: 0,
        })
      } finally {
        // Moved BACK before `cleanup()`: every one of these tables carries
        // `legal_entity_id REFERENCES legal_entity(id)` with no ON DELETE action, and
        // `legal_entity` is the one table truncation never empties — a row left in entity 2
        // makes the entity undeletable and leaks into every file after this one.
        await ownerPool().query('UPDATE review_queue_item SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [movingItem.id])
        await ownerPool().query('UPDATE attendance_record SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [r2.id])
        await ownerPool().query('UPDATE employment_contract SET legal_entity_id = default_legal_entity_id() WHERE id = $1', [c2.id])
        await second?.cleanup()
      }
    })

    it('`signed_offline` needs an APPLIED sheet_sign receipt — a `rejected` one naming the sheet leaves it false', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const sheet = await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })
      const device = await ensureSyncDeviceClientFixture({ siteId: org.siteId, departmentId })
      // `sync_outbox_receipt_rejected_has_reason` (0305:194-195) wants the reason;
      // `target_matches_kind` lets a `sheet_sign` receipt name a sheet whatever its result.
      await ownerPool().query(
        `INSERT INTO sync_outbox_receipt
           (idempotency_key, device_client_id, command_kind, result, daily_sheet_id, captured_at, rejection_reason)
         VALUES ('p3-t27-list-sheet-sign-rejected-1', $1, 'sheet_sign', 'rejected', $2, $3::timestamptz, 'already signed')`,
        [device.id, sheet.id, `${DAY}T18:05:00+03:00`],
      )
      const { agent } = await app.asStaff()
      const before = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(before, [200])
      expect(((before.body as ListDailySheetsResponse).rows[0] as DailySheetListRow).signed_offline, 'a refused signature is not a signature').toBe(false)

      await ownerPool().query(
        `INSERT INTO sync_outbox_receipt
           (idempotency_key, device_client_id, command_kind, applied_at, result, daily_sheet_id, captured_at)
         VALUES ('p3-t27-list-sheet-sign-applied-2', $1, 'sheet_sign', now(), 'applied', $2, $3::timestamptz)`,
        [device.id, sheet.id, `${DAY}T18:06:00+03:00`],
      )
      const after = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(after, [200])
      expect(((after.body as ListDailySheetsResponse).rows[0] as DailySheetListRow).signed_offline).toBe(true)
    })

    it('`open_queue_item_count` counts every UNRESOLVED status — open, deferred AND escalated — and not a resolved one', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const men = await Promise.all([1, 2, 3, 4].map((n) => seedContractFixture({ n, siteId: org.siteId, departmentId })))
      const [openMan, deferredMan, escalatedMan, resolvedMan] = men as [typeof men[0], typeof men[0], typeof men[0], typeof men[0]]
      // Four distinct subjects: the partial UNIQUE (0302:133-135) is `(kind, subject_key) WHERE
      // status <> 'resolved'`, so one man could not hold an open AND a deferred item at once.
      const item = (man: typeof openMan, status: 'open' | 'deferred' | 'escalated' | 'resolved') =>
        seedReviewQueueItemFixture({
          kind: 'over_16h_person_day',
          subjectRef: { person_id: man.personId, entry_date: DAY },
          siteId: org.siteId,
          departmentId,
          personId: man.personId,
          status,
        })
      await item(openMan, 'open')
      await item(deferredMan, 'deferred')
      await item(escalatedMan, 'escalated')
      await item(resolvedMan, 'resolved')
      await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })

      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(response, [200])
      const row = (response.body as ListDailySheetsResponse).rows[0] as DailySheetListRow
      expect(row.open_queue_item_count, 'open + deferred + escalated; a deferral does not close a question and an escalation raises it').toBe(3)
    })

    it('`?department=&site=&date=` still addresses the department-day and materialises its reusable row', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const { agent } = await app.asStaff()
      expect(await countSheets()).toBe(0)
      const response = await agent.get(`/api/daily-sheets?department=${departmentId}&site=${org.siteId}&date=${DAY}`)
      assertSanity(response, [200])
      expect((response.body as ListDailySheetsResponse).rows).toHaveLength(1)
      expect(await countSheets(), 'site is an extra list filter, not a different department-day address').toBe(1)
    })

    it('the row\'s untouched columns come off the row: a `note` set by hand comes back, `legal_entity_id` is the entity\'s, the phase-6 columns are the row\'s nulls', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const sheet = await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })
      await ownerPool().query("UPDATE daily_sheet SET note = 'ملاحظة على الكشف' WHERE id = $1", [sheet.id])
      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(response, [200])
      const row = (response.body as ListDailySheetsResponse).rows[0] as DailySheetListRow
      expect(row.note, 'read off the row, never hard-coded null').toBe('ملاحظة على الكشف')
      expect(row.legal_entity_id).toBe(org.legalEntityId)
      expect(row.template_id).toBeNull()
      expect(row.document_key).toBeNull()
      expect(row.client_signed_by).toBeNull()
      expect(row.client_signed_at).toBeNull()
      expect(Object.keys(row).toSorted()).toEqual([
        'actual', 'client_signed_at', 'client_signed_by', 'created_at', 'department_id', 'department_name_ar',
        'document_key', 'exception_count', 'headcount', 'id', 'legal_entity_id', 'note', 'open_queue_item_count',
        'sheet_date', 'signed_offline', 'site_id', 'site_name_ar', 'status', 'supervisor_signed_at',
        'supervisor_signed_by', 'template_id', 'updated_at',
      ])
    })

    it('a record on the ENDED contract (effective_to = the day) is out of headcount, actual AND exception_count — the population rule applies to every number, not only the count', async () => {
      const org = await seedOrgFixture()
      const departmentId = org.openDepartmentId
      const c1 = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId })
      const ended = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId, effectiveTo: DAY })
      // BOTH contracts rostered, so the ended one's record is in roster and carries payable
      // seconds the fixture may write (the payable layer's trigger refuses a hand UPDATE).
      await seedRosterCoverFixture({ contractIds: [c1.id, ended.id], period: PERIOD, hours: 8 })
      await seedAttendanceRecordFixture({ employmentContractId: c1.id, departmentId, entryDate: DAY, deviceSeconds: 28_800, payableSeconds: 28_800 })
      // The fixture checks no effectivity, so the ended contract CAN carry a record on DAY;
      // a `correction` makes it an exception too, so all three numbers would move if admitted.
      const stray = await seedAttendanceRecordFixture({ employmentContractId: ended.id, departmentId, entryDate: DAY, deviceSeconds: 5_400, payableSeconds: 5_400 })
      await seedAttendanceAdjustmentFixture({ attendanceRecordId: stray.id, kind: 'correction', fromSeconds: 5_400, toSeconds: 5_400 })
      await seedDailySheetFixture({ departmentId, siteId: org.siteId, sheetDate: DAY })

      const { agent } = await app.asStaff()
      const response = await agent.get(`/api/daily-sheets?department=${departmentId}&date=${DAY}`)
      assertSanity(response, [200])
      const row = (response.body as ListDailySheetsResponse).rows[0] as DailySheetListRow
      expect([row.headcount, row.actual.seconds, row.exception_count], 'c1 only; the ended contract\'s 5 400 s and its correction are nobody\'s on this sheet').toEqual([1, 28_800, 0])
    })
  })

  describe('sanity — the numbers are read-time (ORCHESTRATION §2.5 A «reaches the writer»)', () => {
    it('none of the card\'s numbers is a daily_sheet column — a fixture cannot write the outcome this file asserts', async () => {
      const { rows } = await ownerPool().query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'daily_sheet'",
      )
      const columns = new Set(rows.map((row) => row.column_name))
      for (const name of [
        'headcount',
        'actual',
        'exception_count',
        'open_queue_item_count',
        'signed_offline',
        'department_name_ar',
        'site_name_ar',
      ]) {
        expect(columns.has(name), `${name} must be computed by the route, never stored`).toBe(false)
      }
      expect(columns.has('sheet_date') && columns.has('status'), '0305:31-58 — the subject columns are there').toBe(true)
    })
  })
})
