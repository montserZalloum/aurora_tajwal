import {
  type ErrorEnvelope,
  type MismatchResponse,
  type MismatchRow,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  DECLARED_DEPARTMENT_SECONDS,
  DECLARED_PER_CONTRACT,
  DEPARTMENT_A_CONTRACTS,
  P2_ACTUAL_SECONDS,
  P2_DEVICE_SECONDS,
  P3_ACTUAL_SECONDS,
  P3_REST_DAY_WORKED,
  P3_REST_DAY_ZERO,
  P3_SECOND_REST_DAY_WORKED,
  PERIOD,
  rosterSecondsFor,
  seedComparisonWorld,
  seedReviewQueueItemFixture,
  type ComparisonWorld,
} from '../../fixtures/p3/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * P3-T30 — `GET /api/attendance/mismatch` (T-13; spec §2.17, §4:459; `grid.ts`'s
 * `mismatchQuerySchema` / `MismatchResponse` are the contract — «take the shape from the
 * Zod schema, never from §4's prose», PD-159). The orchestrator's falsifier, written FIRST
 * (PD-179, PD-214: `comparison.service.ts` and this route left T11's cell for want of a spec).
 *
 * ## Where the red comes from
 *
 * `grid.controller.ts` registers `grid` and `person-month` only; `attendance-grid.module.ts`
 * says in words that the two comparison GETs «are deferred to P3-T30 (PD-214) and register
 * no controller». Every request below answers Nest's router-miss 404 in the real envelope
 * today; behind it `PgGridService.mismatch()` throws `owedBy('GridService.mismatch',
 * 'P3-T30')` (`grid.service.ts:58-59`). Every assertion states the FUTURE 200/403/422.
 *
 * ## What this file is really guarding
 *
 *   1. **The three numbers, and which two gaps are findings** (`grid.ts`'s T-13 header:
 *      «THERE ARE THREE NUMBERS AND ONLY TWO OF THE THREE GAPS ARE FINDINGS»). `roster_hours`
 *      is Σ `roster_seconds` of `rosterDays()` over the month (PH-INCLUSIVE — phase 2's
 *      `RosterHours`, `roster-day.ts:52-53`; the walk PD-118 says nobody writes a fourth
 *      copy of); `actual_hours` is Σ `payable_seconds` (spec §2.17; `c8`'s truth hierarchy —
 *      never `device_seconds`); `declared_hours` is the department's declaration
 *      (`variance.ts`'s `heads × duty × 3600 × days`) apportioned EVENLY over the
 *      department's contracts in the period (PD-312), `null` where the department declared
 *      nothing or the contract has no department. `beyond_tolerance` is true when EITHER
 *      `|actual − roster|` or `|actual − declared|` exceeds the band, STRICTLY (PD-311). P1 is
 *      the row that separates the two: 0 against its roster, −40 h against the declaration.
 *   2. **The band is the request's, or the rule's** (PD-311, PD-546): `tolerance.seconds` echoes
 *      `?tolerance_seconds=` when named; when not, `tolerance` is null and each row carries its
 *      contract's resolved `grace_policy.roster_mismatch_tolerance_hours` (24 h default); a
 *      wider band un-flags P1 and leaves P2. The value arrives as the STRING `'150000'` —
 *      PD-294's precondition, «owed by P3-T30 for `tolerance_seconds`, `mismatch_only`».
 *   3. **INV-9**: `mismatch_only` narrows `rows` and nothing else — `total_row_count`,
 *      `totals` and `rollup` are over the FULL scoped set (`grid.ts`: «narrows the rows,
 *      never the totals»; `MismatchRollupRow`: «so the client stops re-summing the rows it
 *      has»). The rollup is per SITE and carries BOTH deviations.
 *   4. **A GET writes nothing** (PD-312; `inv-02`'s mechanism, CONVENTIONS §4). The route READS
 *      the open `roster_mismatch` item for `{employment_contract_id, period}` into
 *      `review_queue_item_id` and never raises one — the count of `review_queue_item` before
 *      and after a request whose rows are beyond the band is the same. The detector that
 *      raises is a separate dated row (P3-T33) with its own falsifier.
 *   5. **The JPMC case**: `rest_days_worked` lists the days of the month a record exists on
 *      a pattern REST day (`day_kind = 'rest'`), by day number — P3's Friday 3 July.
 *   6. **PD-243**: `job_no` is `string | null` — P3's person has no `master_job_number`.
 *   7. **The department is nullable and the row still ships** — P5 has none and no roster
 *      (`MismatchRow.department_id`: «a non-null type here is a server obliged to invent a
 *      department»; PD-309's kin).
 *   8. **Permission**: `attendance.roster_mismatch.read` (`screens.ts:113`, `matrix.ts:292`;
 *      PD-293) — proved by a refusal from an account holding only
 *      `attendance.attendance_record.read` AND a success from one holding only the code.
 *   9. **Tenancy** (ORCHESTRATION §2.5 A): every filter is a query predicate on a LIST, so a
 *      session in a second legal entity gets an EMPTY list — never 403, never 404, never a
 *      foreign row (`grid.controller.ts`'s own rule for `grid`; PD-223) — and so does
 *      `?contract=<entity 1's id>`.
 *
 * ## Pins, sourced
 *
 *   · `200` — a GET with no `@HttpCode()`. `422 ValidationFailed` — `validation.pipe.ts:33`;
 *     `tolerance_seconds` is `.min(0).max(360_000)`, the schema is a `strictObject`
 *     (`?scope=` is exactly the retired §4 key PD-159 says the schema refuses).
 *   · Hours strings are PD-226's form — «`"14"`, `"8.3"`, `"0"`», at most one decimal, no
 *     trailing zero — so 208 h is `'208'`. Every number here is whole hours by construction.
 *   · Row order: `person.name_ar`, then `employment_contract_id` — `grid.service.ts`'s
 *     `contractsQuery` ORDER BY, the order T-1 renders. Rollup order: `site_name_ar`, `site_id`.
 *   · The scoped population is the grid's own predicate (`grid.service.ts:163-180`): a
 *     contract of the entity with `effective_from < period end AND (effective_to IS NULL OR
 *     effective_to > period start)`, whatever its department.
 *   · Ruled for T30: `deviation_vs_declared` on the rollup and the totals sums only rows
 *     with a declaration, `null` when none has one; `declared_hours` likewise.
 *
 * ## Boundary (PD-152)
 *
 * `roster-vs-actual.spec.ts` owns T-14 (day grain, `column_totals`, `deviations_only`).
 * `inv-09-grid-totals` owns T-1's totals. Neither is re-proved here.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(
    response.status,
    'a registered route that 500s is the scoped()+ORDER BY / FILTER (WHERE …) trap (tasks.md P3-T26 F4) unmet',
  ).not.toBe(500)
}

/** PD-226's rendering for a WHOLE number of hours — what almost every pin here is. */
function wholeHours(seconds: number): string {
  const hours = seconds / 3600
  if (!Number.isInteger(hours)) throw new Error(`${seconds} s is not a whole number of hours`)
  return String(hours)
}

/** PD-226's form for a non-whole, non-negative quantity: at most one decimal, HALF-UP, no
 *  trailing zero — a closed form over tenths of an hour (360 s), never the SUT's helper. */
function tenthHours(seconds: number): string {
  if (seconds < 0) throw new Error('tenthHours pins non-negative quantities only')
  const tenths = Math.floor(seconds / 360 + 0.5)
  return Number.isInteger(tenths / 10) ? String(tenths / 10) : (tenths / 10).toFixed(1)
}

function url(params: Record<string, string>): string {
  const search = new URLSearchParams({ period: PERIOD, ...params })
  return `/api/attendance/mismatch?${search.toString()}`
}

const P1_ROSTER = rosterSecondsFor(8)
const P1_ACTUAL = P1_ROSTER
const P4_ROSTER = rosterSecondsFor(12)
const P4_ACTUAL = P4_ROSTER

describe('GET /api/attendance/mismatch — P3-T30 (PD-179/PD-214; grid.ts mismatchQuerySchema / MismatchResponse)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('sanity: nothing the rows assert is a column the fixture could have written (§2.5 A, «reaches the writer»)', async () => {
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'attendance_record'`,
    )
    const columns = new Set(rows.map((row) => row.column_name))
    for (const derived of ['beyond_tolerance', 'deviation_vs_roster', 'deviation_vs_declared', 'declared_hours', 'roster_hours', 'rest_days_worked']) {
      expect(columns.has(derived), `${derived} must be read-time, not a column`).toBe(false)
    }
  })

  describe('the unfiltered list', () => {
    let world: ComparisonWorld
    let openItemId: string
    let body: MismatchResponse
    let queueRowsBefore: string
    let queueRowsAfter: string

    beforeAll(async () => {
      // setup.ts:15-18: the harness truncates before each TEST, so a describe-level
      // `beforeAll` runs on whatever the PREVIOUS FILE left behind — and fixture ids are
      // deterministic (the P3-T30 lane found the collision, PD-190's shape). Sweep first.
      await truncateAll()
      world = await seedComparisonWorld()
      const open = await seedReviewQueueItemFixture({
        kind: 'roster_mismatch',
        subjectRef: { employment_contract_id: world.p2.id, period: PERIOD },
        personId: world.p2.personId,
        siteId: world.org.siteId,
        departmentId: world.departmentA,
      })
      openItemId = open.id
      // A RESOLVED item on P3 — must NOT surface (only an open item is «the item raised»).
      await seedReviewQueueItemFixture({
        kind: 'roster_mismatch',
        subjectRef: { employment_contract_id: world.p3.id, period: PERIOD },
        personId: world.p3.personId,
        siteId: world.org.siteId,
        departmentId: world.departmentB,
        status: 'resolved',
        resolutionKind: 'acknowledged',
        resolvedBy: 'fixture',
        resolvedAt: '2026-08-05T09:00:00Z',
      })
      const count = async (): Promise<string> =>
        (await ownerPool().query<{ count: string }>('SELECT count(*)::text AS count FROM review_queue_item')).rows[0]!.count
      queueRowsBefore = await count()
      const { agent } = await app.asStaff()
      const response = await agent.get(url({}))
      assertSanity(response, [200])
      body = response.body as MismatchResponse
      queueRowsAfter = await count()
    })

    function rowOf(contractId: string): MismatchRow {
      const row = body.rows.find((candidate) => candidate.employment_contract_id === contractId)
      if (!row) throw new Error(`no row for ${contractId} in ${JSON.stringify(body.rows.map((r) => r.employment_contract_id))}`)
      return row
    }

    it('answers every contract of the entity employed in the period — six rows, ordered by name then contract id — at the DEFAULT band, with a trace id', () => {
      expect(body.period).toBe(PERIOD)
      // PD-546: no band named → no single echo; every row carries the rule's band, here the
      // `grace_policy` template default (24 h) since no rule overrides it.
      expect(body.tolerance).toBeNull()
      expect(body.rows.map((row) => row.tolerance)).toEqual(body.rows.map(() => ({ seconds: 24 * 3600 })))
      expect(body.trace_id, 'every response carries a correlation id').toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      expect(body.total_row_count).toBe(6)
      expect(body.rows).toHaveLength(6)
      const expectedOrder = [...body.rows]
        .map((row) => ({ id: row.employment_contract_id, name: world.namesByContract.get(row.employment_contract_id) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((entry) => entry.id)
      expect(body.rows.map((row) => row.employment_contract_id)).toEqual(expectedOrder)
      for (const row of body.rows) {
        expect(row.name_ar).toBe(world.namesByContract.get(row.employment_contract_id))
        expect(row.job_no).toBe(world.jobNoByContract.get(row.employment_contract_id) ?? null)
        expect(row.period).toBe(PERIOD)
        expect(row.pattern_name_ar).toBe(row.pattern_code === null ? null : 'تغطية 2026-07')
      }
    })

    it('pages the computed set after sorting while keeping full-set mismatch totals', async () => {
      await truncateAll()
      await seedComparisonWorld()
      const { agent } = await app.asStaff()
      const { all } = await expectPagedList(agent, '/api/attendance/mismatch', {
        query: { period: PERIOD },
        limit: 2,
        orderKey: 'employment_contract_id',
        totalsKeys: [
          'roster_hours',
          'declared_hours',
          'actual_hours',
          'deviation_vs_roster',
          'deviation_vs_declared',
          'mismatch_count',
        ],
      })
      expect(all.total_row_count).toBe(6)
    })

    it('P1 — actual equals the roster and overshoots the declared third by 42.7 h: within one band, beyond the other, flagged (the two gaps that are findings; PD-313 counts the assignment-less P6 as a head)', () => {
      const row = rowOf(world.p1.id)
      expect(row).toMatchObject({
        person_id: world.p1.personId,
        site_id: world.org.siteId,
        department_id: world.departmentA,
        department_name_ar: world.departmentAName,
        pattern_name_ar: 'تغطية 2026-07',
        roster_hours: wholeHours(P1_ROSTER),
        declared_hours: tenthHours(DECLARED_PER_CONTRACT),
        actual_hours: wholeHours(P1_ACTUAL),
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: { seconds: P1_ACTUAL - DECLARED_PER_CONTRACT },
        beyond_tolerance: true,
        rest_days_worked: [],
        review_queue_item_id: null,
      })
      expect(row.pattern_code, 'the cover names a pattern').toEqual(expect.any(String))
      expect(DEPARTMENT_A_CONTRACTS, 'sanity: the divisor counts P6, who has no assignment').toBe(3)
      expect(DECLARED_PER_CONTRACT, 'sanity: a third of 496 h is 165 h 20 min').toBe(595_200)
    })

    it('P2 — short by 154 h against the roster (Σ payable, NEVER device — the machine read 6 h more), carries the OPEN roster_mismatch item, and the GET raised nothing', () => {
      const row = rowOf(world.p2.id)
      expect(P2_DEVICE_SECONDS, 'sanity: the fixture separates the two columns (c8)').not.toBe(P2_ACTUAL_SECONDS)
      expect(row.actual_hours, 'Σ payable_seconds, never device_seconds').not.toBe(wholeHours(P2_DEVICE_SECONDS))
      expect(row).toMatchObject({
        roster_hours: wholeHours(P1_ROSTER),
        declared_hours: tenthHours(DECLARED_PER_CONTRACT),
        actual_hours: wholeHours(P2_ACTUAL_SECONDS),
        deviation_vs_roster: { seconds: P2_ACTUAL_SECONDS - P1_ROSTER },
        deviation_vs_declared: { seconds: P2_ACTUAL_SECONDS - DECLARED_PER_CONTRACT },
        beyond_tolerance: true,
        rest_days_worked: [],
        review_queue_item_id: openItemId,
      })
      expect(queueRowsAfter, 'a read raises no queue item (PD-312)').toBe(queueRowsBefore)
    })

    it('P3 — no declaration (null, not zero), the two Fridays it worked listed ascending (a recorded zero on a third is not a day worked), a resolved item NOT surfaced, job_no null (PD-243)', () => {
      const row = rowOf(world.p3.id)
      expect(row).toMatchObject({
        department_id: world.departmentB,
        department_name_ar: world.departmentBName,
        job_no: null,
        pattern_name_ar: 'تغطية 2026-07',
        roster_hours: wholeHours(P1_ROSTER),
        declared_hours: null,
        actual_hours: wholeHours(P3_ACTUAL_SECONDS),
        deviation_vs_roster: { seconds: P3_ACTUAL_SECONDS - P1_ROSTER },
        deviation_vs_declared: null,
        beyond_tolerance: true,
        rest_days_worked: [P3_REST_DAY_WORKED, P3_SECOND_REST_DAY_WORKED],
        review_queue_item_id: null,
      })
      expect(row.rest_days_worked).not.toContain(P3_REST_DAY_ZERO)
    })

    it('P6 — employed in department A with NO pattern assignment and no records: a third of the declaration, nothing rostered, beyond the band (PD-313)', () => {
      expect(rowOf(world.p6.id)).toMatchObject({
        department_id: world.departmentA,
        pattern_code: null,
        pattern_name_ar: null,
        roster_hours: '0',
        declared_hours: tenthHours(DECLARED_PER_CONTRACT),
        actual_hours: '0',
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: { seconds: -DECLARED_PER_CONTRACT },
        beyond_tolerance: true,
        rest_days_worked: [],
      })
    })

    it('the queue slot is keyed by kind AND period (PD-312): another kind, or the same kind in another month, is not this row’s item', async () => {
      // PD-147: the harness truncates before each TEST — the describe's world is gone; re-seed.
      const world = await seedComparisonWorld()
      await seedReviewQueueItemFixture({
        kind: 'unpaired_punch',
        subjectRef: { punch_event_id: 'PUNCH-T30-OTHER-KIND' },
        personId: world.p1.personId,
        siteId: world.org.siteId,
        departmentId: world.departmentA,
      })
      await seedReviewQueueItemFixture({
        kind: 'roster_mismatch',
        subjectRef: { employment_contract_id: world.p1.id, period: '2026-06' },
        personId: world.p1.personId,
        siteId: world.org.siteId,
        departmentId: world.departmentA,
      })
      const { agent } = await app.asStaff()
      const again = await agent.get(url({}))
      assertSanity(again, [200])
      const p1 = (again.body as MismatchResponse).rows.find((row) => row.employment_contract_id === world.p1.id)
      expect(p1?.review_queue_item_id, 'neither another kind nor another period fills this row’s slot').toBeNull()
    })

    it('P4 — the exact row on the second site: nothing beyond, nothing declared', () => {
      expect(rowOf(world.p4.id)).toMatchObject({
        site_id: world.siteTwo.siteId,
        roster_hours: wholeHours(P4_ROSTER),
        declared_hours: null,
        actual_hours: wholeHours(P4_ACTUAL),
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: null,
        beyond_tolerance: false,
        rest_days_worked: [],
      })
    })

    it('P5 — a contract with no department and no roster is still a row, with both department fields null', () => {
      expect(rowOf(world.p5.id)).toMatchObject({
        department_id: null,
        department_name_ar: null,
        pattern_code: null,
        pattern_name_ar: null,
        roster_hours: '0',
        declared_hours: null,
        actual_hours: '0',
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: null,
        beyond_tolerance: false,
      })
    })

    it('totals and the per-site rollup are over the full set, carry BOTH deviations, and count four mismatches', () => {
      const siteOneRoster = 3 * P1_ROSTER
      const siteOneActual = P1_ACTUAL + P2_ACTUAL_SECONDS + P3_ACTUAL_SECONDS
      const siteOneDeclaredActual = P1_ACTUAL + P2_ACTUAL_SECONDS
      // Σ of the three TRUNCATED shares (PD-313), which for 496 h over three is exact.
      const siteOneDeclared = DEPARTMENT_A_CONTRACTS * DECLARED_PER_CONTRACT
      expect(siteOneDeclared).toBe(DECLARED_DEPARTMENT_SECONDS)
      expect(body.totals).toEqual({
        roster_hours: wholeHours(siteOneRoster + P4_ROSTER),
        declared_hours: wholeHours(siteOneDeclared),
        actual_hours: wholeHours(siteOneActual + P4_ACTUAL),
        deviation_vs_roster: { seconds: siteOneActual + P4_ACTUAL - (siteOneRoster + P4_ROSTER) },
        deviation_vs_declared: { seconds: siteOneDeclaredActual - siteOneDeclared },
        mismatch_count: 4,
      })
      expect(body.rollup.map((row) => row.site_id)).toEqual(
        [...body.rollup]
          .sort((a, b) => a.site_name_ar.localeCompare(b.site_name_ar) || a.site_id.localeCompare(b.site_id))
          .map((row) => row.site_id),
      )
      expect(body.rollup).toHaveLength(2)
      expect(body.rollup.find((row) => row.site_id === world.org.siteId)).toEqual({
        site_id: world.org.siteId,
        site_name_ar: world.siteOneName,
        row_count: 5,
        roster_hours: wholeHours(siteOneRoster),
        declared_hours: wholeHours(siteOneDeclared),
        actual_hours: wholeHours(siteOneActual),
        deviation_vs_roster: { seconds: siteOneActual - siteOneRoster },
        deviation_vs_declared: { seconds: siteOneDeclaredActual - siteOneDeclared },
        mismatch_count: 4,
      })
      expect(body.rollup.find((row) => row.site_id === world.siteTwo.siteId)).toEqual({
        site_id: world.siteTwo.siteId,
        site_name_ar: world.siteTwoName,
        row_count: 1,
        roster_hours: wholeHours(P4_ROSTER),
        declared_hours: null,
        actual_hours: wholeHours(P4_ACTUAL),
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: null,
        mismatch_count: 0,
      })
    })
  })

  describe('the band, the narrowing and the filters (PD-294: every value below is a URL STRING)', () => {
    it('`?tolerance_seconds=160000` is echoed back and un-flags P1 (153 600 s ≤ 160 000) while P2, P3 and P6 stay beyond — and `0` is a ZERO band, not an omission', async () => {
      const world = await seedComparisonWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(url({ tolerance_seconds: '160000' }))
      assertSanity(response, [200])
      const body = response.body as MismatchResponse
      expect(body.tolerance).toEqual({ seconds: 160_000 })
      expect(body.rows.every((row) => row.tolerance.seconds === 160_000), 'a named band judges every row').toBe(true)
      const flagged = body.rows.filter((row) => row.beyond_tolerance).map((row) => row.employment_contract_id).sort()
      expect(flagged).toEqual([world.p2.id, world.p3.id, world.p6.id].sort())
      expect(body.totals.mismatch_count).toBe(3)
      expect(body.rollup.find((row) => row.site_id === world.org.siteId)?.mismatch_count).toBe(3)

      // `??`, never `||`: the slider's own `min={0}` is a request for a zero band.
      const zero = await agent.get(url({ tolerance_seconds: '0' }))
      assertSanity(zero, [200])
      const zeroBody = zero.body as MismatchResponse
      expect(zeroBody.tolerance, 'a zero band is echoed as zero, not replaced by the constant').toEqual({ seconds: 0 })
      expect(zeroBody.rows.find((row) => row.employment_contract_id === world.p4.id)?.beyond_tolerance, 'P4 is exact: zero gap at a zero band is not beyond').toBe(false)
      expect(zeroBody.totals.mismatch_count).toBe(4)
    })

    it('the boundary is STRICT: a band equal to the gap does not flag it (PD-311)', async () => {
      const world = await seedComparisonWorld()
      const { agent } = await app.asStaff()
      const gap = Math.abs(P1_ACTUAL - DECLARED_PER_CONTRACT)
      const atGap = await agent.get(url({ tolerance_seconds: String(gap) }))
      assertSanity(atGap, [200])
      const p1AtGap = (atGap.body as MismatchResponse).rows.find((row) => row.employment_contract_id === world.p1.id)
      expect(p1AtGap?.beyond_tolerance, `|−${gap}| > ${gap} is false`).toBe(false)
      const under = await agent.get(url({ tolerance_seconds: String(gap - 1) }))
      assertSanity(under, [200])
      const p1Under = (under.body as MismatchResponse).rows.find((row) => row.employment_contract_id === world.p1.id)
      expect(p1Under?.beyond_tolerance).toBe(true)
    })

    it('`?mismatch_only=true` narrows the rows to the four beyond the band and leaves total_row_count, totals and rollup over the full set (INV-9)', async () => {
      const world = await seedComparisonWorld()
      const { agent } = await app.asStaff()
      const full = await agent.get(url({}))
      assertSanity(full, [200])
      const narrowed = await agent.get(url({ mismatch_only: 'true' }))
      assertSanity(narrowed, [200])
      const fullBody = full.body as MismatchResponse
      const body = narrowed.body as MismatchResponse
      expect(body.rows.map((row) => row.employment_contract_id).sort()).toEqual([world.p1.id, world.p2.id, world.p3.id, world.p6.id].sort())
      expect(body.rows.every((row) => row.beyond_tolerance)).toBe(true)
      expect(body.total_row_count).toBe(6)
      expect(body.totals).toEqual(fullBody.totals)
      expect(body.rollup).toEqual(fullBody.rollup)
      // `false` is the unfiltered list, and `'false'` must coerce too.
      const explicitFalse = await agent.get(url({ mismatch_only: 'false' }))
      assertSanity(explicitFalse, [200])
      expect((explicitFalse.body as MismatchResponse).rows).toHaveLength(6)
    })

    it('`?department=`, `?person=`, `?site=`, `?contract=` each narrow the set — and the rollup and totals follow the narrowed set', async () => {
      const world = await seedComparisonWorld()
      const { agent } = await app.asStaff()

      const byDepartment = await agent.get(url({ department: world.departmentA }))
      assertSanity(byDepartment, [200])
      const department = byDepartment.body as MismatchResponse
      expect(department.rows.map((row) => row.employment_contract_id).sort()).toEqual([world.p1.id, world.p2.id, world.p6.id].sort())
      expect(department.total_row_count).toBe(3)
      expect(department.rollup).toHaveLength(1)
      expect(department.rollup[0]).toMatchObject({ site_id: world.org.siteId, row_count: 3, mismatch_count: 3 })
      expect(department.totals.mismatch_count).toBe(3)
      expect(department.totals.roster_hours).toBe(wholeHours(2 * P1_ROSTER))

      const byPerson = await agent.get(url({ person: world.p3.personId }))
      assertSanity(byPerson, [200])
      const person = byPerson.body as MismatchResponse
      expect(person.rows.map((row) => row.employment_contract_id)).toEqual([world.p3.id])
      expect(person.total_row_count).toBe(1)

      // PD-313: the divisor is the DEPARTMENT's population, never the filtered set — one man
      // alone on the page still carries HIS third, not the department's whole 496 h.
      const alone = await agent.get(url({ person: world.p1.personId }))
      assertSanity(alone, [200])
      const p1Alone = (alone.body as MismatchResponse).rows[0]
      expect(p1Alone?.employment_contract_id).toBe(world.p1.id)
      expect(p1Alone?.declared_hours).toBe(tenthHours(DECLARED_PER_CONTRACT))
      expect(p1Alone?.deviation_vs_declared).toEqual({ seconds: P1_ACTUAL - DECLARED_PER_CONTRACT })

      const bySite = await agent.get(url({ site: world.siteTwo.siteId }))
      assertSanity(bySite, [200])
      const site = bySite.body as MismatchResponse
      expect(site.rows.map((row) => row.employment_contract_id)).toEqual([world.p4.id])
      expect(site.rollup.map((row) => row.site_id)).toEqual([world.siteTwo.siteId])
      expect(site.totals.mismatch_count).toBe(0)
      expect(site.totals.declared_hours).toBeNull()
      expect(site.totals.deviation_vs_declared).toBeNull()

      const byContract = await agent.get(url({ contract: world.p5.id }))
      assertSanity(byContract, [200])
      const contract = byContract.body as MismatchResponse
      expect(contract.rows).toHaveLength(1)
      expect(contract.rows[0]).toMatchObject({ employment_contract_id: world.p5.id, department_id: null })
      expect(contract.totals.declared_hours).toBeNull()

      // An unknown department is a filter that matches nothing — an EMPTY list, never a 404
      // (`grid.controller.ts`: «an EMPTY grid (a list read, never a 404)»).
      const nobody = await agent.get(url({ department: 'DEPT-T30-NOBODY' }))
      assertSanity(nobody, [200])
      const empty = nobody.body as MismatchResponse
      expect(empty.rows).toEqual([])
      expect(empty.total_row_count).toBe(0)
      expect(empty.rollup).toEqual([])
      expect(empty.totals).toEqual({
        roster_hours: '0',
        declared_hours: null,
        actual_hours: '0',
        deviation_vs_roster: { seconds: 0 },
        deviation_vs_declared: null,
        mismatch_count: 0,
      })
    })

    it('garbage is 422 ValidationFailed, never coerced into a number: tolerance_seconds=abc / −1 / 400000, mismatch_only=maybe, the retired ?scope= key, a bad period', async () => {
      const { agent } = await app.asStaff()
      const bad: Record<string, string>[] = [
        { tolerance_seconds: 'abc' },
        { tolerance_seconds: '-1' },
        { tolerance_seconds: '400000' },
        { tolerance_seconds: '1.5' },
        { mismatch_only: 'maybe' },
        { scope: 'site' },
        { tolerance: '6' },
        { period: '2026-13' },
      ]
      for (const params of bad) {
        const response = await agent.get(url(params))
        expect(response.status, JSON.stringify(params) + ' ' + response.text).toBe(422)
        expect((response.body as ErrorEnvelope).code, JSON.stringify(params)).toBe('ValidationFailed')
      }
    })
  })

  it('is behind attendance.roster_mismatch.read (screens.ts:113, PD-293): the code alone is 200; attendance_record.read alone, or nothing, is 403', async () => {
    await seedComparisonWorld()
    const holder = await app.asStaffWith(['attendance.roster_mismatch.read'])
    const ok = await holder.agent.get(url({}))
    expect(ok.status, ok.text).toBe(200)

    const gridOnly = await app.asStaffWith(['attendance.attendance_record.read'])
    const refusedGrid = await gridOnly.agent.get(url({}))
    expect(refusedGrid.status, refusedGrid.text).toBe(403)

    const nobody = await app.asStaffWith([])
    const refused = await nobody.agent.get(url({}))
    expect(refused.status, refused.text).toBe(403)
  })

  it('a session in a SECOND legal entity sees an EMPTY list — never 403, never a foreign row, and `?contract=<their id>` matches nothing (tenancy probe, ORCHESTRATION §2.5 A)', async () => {
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const world = await seedComparisonWorld()

      // POSITIVE CONTROL FIRST.
      const own = await app.asStaff()
      const control = await own.agent.get(url({}))
      assertSanity(control, [200])
      expect((control.body as MismatchResponse).total_row_count).toBe(6)

      const foreign = await app.asStaffOf(second.id)
      const probes: Record<string, string>[] = [
        {},
        { contract: world.p1.id },
        { person: world.p2.personId },
        { department: world.departmentA },
        { site: world.org.siteId },
      ]
      for (const params of probes) {
        const probe = await foreign.agent.get(url(params))
        expect(probe.status, JSON.stringify(params) + ' ' + probe.text).toBe(200)
        const body = probe.body as MismatchResponse
        expect(body.rows, JSON.stringify(params)).toEqual([])
        expect(body.total_row_count, JSON.stringify(params)).toBe(0)
        expect(body.rollup, JSON.stringify(params)).toEqual([])
        expect(body.totals.mismatch_count, JSON.stringify(params)).toBe(0)
        expect(body.totals.roster_hours, 'no foreign roster leaks into a total').toBe('0')
        expect(body.totals.actual_hours, 'no foreign actual leaks into a total').toBe('0')
      }
    } finally {
      await second?.cleanup()
    }
  })
})
