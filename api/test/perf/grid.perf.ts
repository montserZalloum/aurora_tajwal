import type { Agent } from 'supertest'
import type { GridResponse } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dateOf, daysInMonth, seedRosterCoverFixture } from '../fixtures/p2/index.js'
import {
  PERF_HEADCOUNT,
  PERF_PERIOD,
  seedPerfCohort,
  type PerfCohort,
} from '../fixtures/p2/perf-shutdown-456.js'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture } from '../fixtures/p1/index.js'
import { seedAttendanceMonthFixture } from '../fixtures/p3/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `gate.md:165-166` — the T-1 monthly grid's two first-paint budgets, verbatim:
 *
 *   | Monthly grid first paint | 456 × 31 = 14,136 cells | < 1.5 s | `grid.perf.ts` + Playwright T-1 timing |
 *   | Monthly grid first paint | 40 × 31                | < 600 ms | same |
 *
 * Both numbers are `PRD.md:2238-2239`'s own two rows — "456 rows × 31 days = 14,136 cells
 * (shutdown department)" and "40 rows × 31 days (typical department)" — and
 * `spec.md:368`'s §2.12 "Scale" bullet restates the first: "456 × 31 = 14,136 cells; row
 * virtualization; … the §7.1 budget is measured at this size." `gate.md`'s own Test column
 * also names "+ Playwright T-1 timing" — that half is the manual gate's job (`gate.md:136`,
 * item 4: "T-1, shutdown department, current month (456 rows): first paint under budget").
 * This file owns the API round trip only: one `GET /api/attendance/grid`, through the real
 * Nest app, never a browser paint.
 *
 * R-24/PD-159 binds the request shape: `department` and `period` are taken from
 * `gridQuerySchema` (`grid.ts:90-101`) — a `z.strictObject` — never invented from spec
 * prose, and the path carries the `/api` prefix `support/app.ts` and CONVENTIONS §4
 * require. Nothing below sends `exceptions_only`; the default (`grid.ts:100`, `false`) is
 * exactly the unfiltered "first paint" this budget is about.
 *
 * ## What this file is really guarding (PD-149 / R-15)
 *
 * `api/vitest.config.ts` excludes `test/perf/**` — twice over, since its own `include` glob
 * is `*.spec.ts` and this is `*.perf.ts` — so `pnpm gate` never runs this file at all. A
 * version whose only assertion were `expect(elapsed).toBeLessThan(1500)` would pass in
 * single-digit milliseconds against today's 404, forever, invisibly, and nobody would ever
 * see it fail. So every `it()` below asserts, IN THIS ORDER: (1) `response.status === 200`,
 * (2) a payload whose SHAPE and row/person/cell counts match exactly what this file itself
 * seeded, and only then (3) the elapsed time. Today (1) fails on the real 404 before (3) is
 * ever reached — the file cannot go green by accident, and it turns green with no edit the
 * day P3-T11 registers the controller with a correct query underneath it.
 *
 * **THE SMALL BUDGET IS NOT DECORATION.** A fixed per-request cost — session lookup,
 * routing, one extra join, serialising a `groups` array that never actually shrinks — would
 * sail comfortably under 1.5 s at 14,136 cells and still show up plainly at 1,240. So both
 * sizes are seeded and measured here, and the SMALL one runs FIRST, cold, before the LARGE
 * query below has had any chance to warm a shared buffer page, a plan, or a lookup-table
 * cache entry — running it second would let the large query's own warm-up flatter the small
 * budget, which is exactly the "large-only budget hides a fixed cost" failure this row
 * exists to catch.
 *
 * ## Where the dataset comes from — corrected against this tree, not against the brief
 *
 * `tasks.md:105` lists `api/test/perf/seed-attendance.ts` (the generator) and
 * `api/db/migrations/0306_attendance_indexes.sql` (index/plan tuning) under **P3-T20**, and
 * this wave's own brief says the dataset "is P3-T20's, not yours" and that this file should
 * be red for a reason naming T20. Both citations were opened against this tree rather than
 * trusted, and neither still says what it said when the brief was written:
 *
 *   · **`0306` is already spoken for.** `api/db/migrations/0306_partition_privileges.sql`
 *     landed under P3-FIX-01 (commit `31f28d1`), before this wave started. `tasks.md:105`'s
 *     migration number is stale — whatever index tuning T20 does will land as `0307` or
 *     later. Reported here rather than fixed: this file may not touch `docs/` or add a
 *     migration.
 *   · **The dataset no longer needs T20's file to exist.** T03a's own fixture bridge,
 *     `seedAttendanceMonthFixture` (`api/test/fixtures/p3/attendance-records.ts:531-688`,
 *     handoff §A.2.11), is already landed, and its own doc comment names THIS file as a
 *     caller — handoff `2026-09-04-p3-t03a-shared-surface.md:389`: "Callers. grid.perf.ts,
 *     paste.perf.ts … and P3-T20, which should subsume it into
 *     `api/test/perf/seed-attendance.ts`." It composes `seedPerfCohort()`
 *     (`p2/perf-shutdown-456.ts:39`, landed for phase 2's own recompute budget) with ONE
 *     `unnest` INSERT (`attendance-records.ts:558-688`) and needs no punch layer, no
 *     pairing and no import path at all — `GridService` reads `attendance_record` directly.
 *     `import.perf.ts` is the sibling with no such bridge (its ~1,560-punch corpus is 51×
 *     below the 80k the import budget needs, `gate.md:128`/PD-149) and is the one that must
 *     throw naming P3-T20; this file is not that file, and treating both alike would leave
 *     this one permanently, silently unwritable for a reason that stopped being true the
 *     day T03a landed. Calling an already-landed fixture helper is composition, not
 *     "seeding the dataset myself" — the thing this wave forbids is hand-rolled INSERTs or
 *     a NEW fixture file, and neither happens below. `api/test/perf/seed-attendance.ts`
 *     stays P3-T20's to write: `spec.md:482` also has it generating a three-year
 *     `punch_event` history for the IMPORT budget, which this file has no use for.
 *
 * ## Golden numbers, and provenance (commit `648f807`, 2026-09-05, `tajwal_test_l1`)
 *
 * `LARGE_CELLS` (456 × 31 = **14,136**) is `PRD.md:2238`'s own product, pinned as a literal
 * below rather than only computed — the same reason `inv-09-grid-totals.spec.ts:375-381`
 * pins its own "14" beside the sum it is checking: a future edit to `PERF_HEADCOUNT` or to
 * `PERF_PERIOD` must not silently drag the assertion along with the constant it exists to
 * check. `SMALL_HEADCOUNT = 40` is THIS FILE's own chosen input (CONVENTIONS §5 — a fixture
 * input, never asserted back against itself, the same status `DEVICE_SECONDS` has in
 * `out-of-roster.spec.ts`'s header) — there is no corpus number to convert here, only
 * `PRD.md:2238-2239`'s own two named sizes, and 40 is the one it names.
 *
 * Measured against a freshly migrated `tajwal_test_l1`, truncated exactly ONCE by
 * `test/perf-setup.ts`'s own `beforeAll` before this file's `beforeAll` runs — never
 * per-test (`test/setup.ts`'s per-test truncation is disabled for the whole run under
 * `VITEST_PERF=1`, which the perf config sets). Nothing else is in the database when the
 * two `it()`s below fire their query: no rule layer is seeded, no other spec's fixtures, and
 * the two cohorts below are the ONLY employment contracts in it. The large cohort
 * (`seedPerfCohort()`) carries its own real roster — `SHD-12`, 12 h on the first 27 days of
 * August, no pattern day at all on the last 4 (`perf-shutdown-456.ts:33-37`'s own
 * `shutdownDays()`); the small cohort is given full-month, every-day, 8 h coverage via
 * `seedRosterCoverFixture` below, so a "typical department" is not secretly out-of-roster on
 * every cell. NEITHER fact changes anything this file asserts — it never reads
 * `totals.actual` or any other money/hours field (see the boundary below) — but recording it
 * is what a perf header owes: carried-forward 44 records that phase 2's three budgets were
 * once measured against a tree where `rostering_day()` answered NULL for 208 of 286
 * contracts, and it was the omission of exactly this paragraph that made that 673 ms
 * uncitable afterwards. Separately: `PRD.md:2234` frames every §7.1 budget as measured
 * against "a seeded three-year dataset: ~2.9M punches, ~720k attendance records…" — phase 3
 * does not seed that here. `spec.md:482` scopes THIS phase's own perf dataset down to the
 * 456×31 month (≈14,136 records, ≈30k punches) alone; the three-year history is
 * `import.perf.ts`'s concern and nobody else's in this phase.
 *
 * ## Where the red comes from
 *
 * `AttendanceGridModule` is registered `controllers: []` (`attendance-grid.module.ts:20`,
 * wired at `app.module.ts:119`), so `GET /api/attendance/grid` 404s in the real error
 * envelope today — there is no controller to reach `GridService`, whose factory
 * (`grid.factories.ts:6-8`) throws `owedBy('GridService', 'P3-T11')` (`not-implemented.ts:11-13`)
 * the instant anything calls it, which is WHY no controller can exist yet, not a second,
 * independent failure. Both `it()`s below fail today on their own first hard assertion —
 * `expect(response.status, response.text).toBe(200)` — never on a bare `toBe(404)`, and the
 * elapsed-time assertion is unreachable today and stays that way until P3-T11 lands.
 * `asStaff()` grants every code in `api/test/authz/matrix.ts` (PD-164, the thirteen
 * attendance ones included), so a `403` cannot masquerade as this file's 404 — the same
 * guarantee `inv-09-grid-totals.spec.ts:397-399` records for this identical route.
 *
 * ## The boundary — what this file does NOT re-prove
 *
 * `inv-09-grid-totals.spec.ts` (landed, same route) owns whether `total_row_count` and the
 * totals narrow correctly under `exceptions_only` (`grid.ts:94-100`); this file sends no
 * filter at all and never compares a filtered request to an unfiltered one.
 * `inv-07.spec.ts` owns blank-vs-zero and the four PD-153 counters. `roster-day-grain.spec.ts`
 * owns the roster walk itself — `seedRosterCoverFixture` is called below only so the small
 * department is not vacuously out-of-roster, never to re-derive what a covered day's hours
 * should be. This file asserts ONLY that the route answers, that the row/person/cell COUNTS
 * match what was seeded (never an hours or money VALUE — nothing below touches `Money` or
 * `Hours`, so `lint:money`'s ban on bare arithmetic over them is not engaged), and the
 * elapsed time. `cell-edit.perf.ts`, `paste.perf.ts` and `import.perf.ts` (this same wave)
 * own their own budgets and build their own fixtures.
 *
 * ## The harness
 *
 * `test/perf-setup.ts` migrates once, truncates ONCE in its own `beforeAll`, then leaves the
 * database alone — sharing `test/setup.ts`'s per-test truncation here would truncate this
 * file's own 15,376-row fixture (14,136 + 1,240) out from under its first `it()`, exactly
 * the failure `perf-setup.ts`'s own header names. So this file seeds BOTH cohorts once, in
 * ONE `beforeAll` (matching `matloob-recompute.perf.ts:61-63`'s pattern), and both `it()`s
 * below share them — there is no per-test reset to lose them to.
 */

const LARGE_BUDGET_MS = 1_500
const SMALL_BUDGET_MS = 600
const SMALL_HEADCOUNT = 40
const LARGE_CELLS = PERF_HEADCOUNT * daysInMonth(PERF_PERIOD)
const SMALL_CELLS = SMALL_HEADCOUNT * daysInMonth(PERF_PERIOD)

type SmallDepartment = { departmentId: string; contractIds: string[] }

/**
 * A SECOND, distinct department — `seedOrgFixture({ n: 2 })` — so the "typical department"
 * budget can be measured independently of `seedPerfCohort()`'s own department (which always
 * uses `n: 1`, unconditionally, inside `seedOrgFixture()` with no arguments). Full-month,
 * every-day, 8 h coverage via `seedRosterCoverFixture` is not on PD-137's mandatory list —
 * this file is not on it — but it composes an existing fixture rather than leaving an
 * unexplained "every cell is out-of-roster" caveat this file would then have to justify not
 * caring about, and it is what "the size it will actually be used" means for a department
 * that is not a shutdown crew.
 */
async function seedSmallDepartment(): Promise<SmallDepartment> {
  const org = await seedOrgFixture({ n: 2 })
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const jobTitleId = lookups.jobTitleIds[0]

  const contractIds: string[] = []
  for (let n = 1; n <= SMALL_HEADCOUNT; n++) {
    const contract = await seedContractFixture({
      n,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId,
    })
    contractIds.push(contract.id)
  }

  await seedRosterCoverFixture({ contractIds, period: PERF_PERIOD, hours: 8 })

  return { departmentId: org.openDepartmentId, contractIds }
}

/**
 * The DB's own count, read independently of the API response — the same "denominator,
 * asserted before the timing" discipline `matloob-recompute.perf.ts:85-92` uses (there,
 * `rostering_projection`; here, `attendance_record` directly). A fast answer over fewer
 * rows than were seeded has not got fast — it has stopped measuring the thing the budget is
 * about.
 */
async function countAttendanceRecords(departmentId: string, period: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM attendance_record
      WHERE department_id = $1 AND entry_date BETWEEN $2::date AND $3::date`,
    [departmentId, dateOf(period, 1), dateOf(period, daysInMonth(period))],
  )
  return Number(rows[0]?.count ?? '0')
}

/**
 * The department-wide cell count `gate.md:165-166`'s own "456 × 31 = 14,136 cells" language
 * names directly — summed over every group's every row's own `cells.length`
 * (`grid.ts:316`), never assumed from `total_row_count * days_in_month` alone, so a response
 * that omitted a group entirely would be caught here rather than agreeing with itself.
 */
function totalCells(body: GridResponse): number {
  return body.groups.reduce(
    (sum, group) => sum + group.rows.reduce((rowSum, row) => rowSum + row.cells.length, 0),
    0,
  )
}

describe('T-1 grid first paint (gate.md:165-166, PRD.md:2238-2239, PD-149/R-15)', () => {
  let app: TestApp
  let agent: Agent
  let largeCohort: PerfCohort
  let smallCohort: SmallDepartment

  beforeAll(async () => {
    app = await createTestApp()
    agent = (await app.asStaff()).agent

    largeCohort = await seedPerfCohort()
    await seedAttendanceMonthFixture({ contractIds: largeCohort.contractIds, period: PERF_PERIOD })

    smallCohort = await seedSmallDepartment()
    await seedAttendanceMonthFixture({ contractIds: smallCohort.contractIds, period: PERF_PERIOD })
  }, 600_000)

  afterAll(async () => {
    await app?.close()
  })

  describe('golden numbers — pinned literally, not merely self-consistent (PRD.md:2238-2239)', () => {
    it('456 × 31 is 14,136 and 40 × 31 is 1,240', () => {
      expect(LARGE_CELLS).toBe(14_136)
      expect(SMALL_CELLS).toBe(1_240)
    })
  })

  // THE SMALL BUDGET RUNS FIRST — cold, before the large query below gets any chance to warm
  // a shared buffer, plan or lookup-table cache entry. See the header's "not decoration"
  // paragraph: a budget met only at the large size can hide a fixed cost that would show up
  // plainly here, and running this one second could let the large query's own warm-up hide
  // exactly that cost.
  it(
    `40 × 31 = ${SMALL_CELLS} cells (typical department) in under ${SMALL_BUDGET_MS} ms`,
    async () => {
      const dbCount = await countAttendanceRecords(smallCohort.departmentId, PERF_PERIOD)
      expect(
        dbCount,
        'the seeded fixture rows, independent of the API and checked before the request',
      ).toBe(SMALL_CELLS)

      const started = performance.now()
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: smallCohort.departmentId, period: PERF_PERIOD })
      const elapsed = performance.now() - started

      console.log(`grid first paint (40 × 31): ${elapsed.toFixed(0)} ms`)

      // RESPONSE FIRST (PD-149/R-15) — fails today on the real 404, printed via
      // response.text, before the elapsed assertion is ever reached.
      expect(response.status, response.text).toBe(200)
      const body = response.body as GridResponse
      expect(body.department_id).toBe(smallCohort.departmentId)
      expect(body.period).toBe(PERF_PERIOD)
      expect(body.days_in_month, 'August 2026 has 31 days').toBe(daysInMonth(PERF_PERIOD))
      expect(
        body.total_row_count,
        'one row per seeded contract (grid.ts:401) — a fast answer over fewer rows is not a fast answer',
      ).toBe(SMALL_HEADCOUNT)
      expect(body.total_person_count, 'one contract per person in this cohort').toBe(
        SMALL_HEADCOUNT,
      )
      expect(
        body.groups.length,
        'no cursor and no page size (grid.ts:85-89) — every group comes back in one response',
      ).toBe(SMALL_HEADCOUNT)
      expect(totalCells(body), 'the size this budget is actually about: 40 × 31').toBe(
        SMALL_CELLS,
      )

      // TIME LAST.
      expect(elapsed).toBeLessThan(SMALL_BUDGET_MS)
    },
    300_000,
  )

  it(
    `456 × 31 = ${LARGE_CELLS} cells (shutdown department) in under ${LARGE_BUDGET_MS} ms`,
    async () => {
      const dbCount = await countAttendanceRecords(largeCohort.departmentId, PERF_PERIOD)
      expect(
        dbCount,
        'the seeded fixture rows, independent of the API and checked before the request',
      ).toBe(LARGE_CELLS)

      const started = performance.now()
      const response = await agent
        .get('/api/attendance/grid')
        .query({ department: largeCohort.departmentId, period: PERF_PERIOD })
      const elapsed = performance.now() - started

      console.log(`grid first paint (456 × 31): ${elapsed.toFixed(0)} ms`)

      expect(response.status, response.text).toBe(200)
      const body = response.body as GridResponse
      expect(body.department_id).toBe(largeCohort.departmentId)
      expect(body.period).toBe(PERF_PERIOD)
      expect(body.days_in_month).toBe(daysInMonth(PERF_PERIOD))
      expect(
        body.total_row_count,
        'one row per seeded contract — a refresh that answered fewer rows has not got fast, it has stopped doing its job',
      ).toBe(PERF_HEADCOUNT)
      expect(body.total_person_count).toBe(PERF_HEADCOUNT)
      expect(
        body.groups.length,
        'no cursor and no page size (grid.ts:85-89)',
      ).toBe(PERF_HEADCOUNT)
      expect(totalCells(body), "the gate's own number: 456 × 31 = 14,136 (gate.md:165)").toBe(
        LARGE_CELLS,
      )

      expect(elapsed).toBeLessThan(LARGE_BUDGET_MS)
    },
    300_000,
  )
})
