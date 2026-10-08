import {
  DEFAULT_MISMATCH_TOLERANCE_SECONDS,
  type ErrorEnvelope,
  type RosterVsActualDay,
  type RosterVsActualResponse,
  type RosterVsActualRow,
} from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { dateOf, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  DAYS_IN_MONTH,
  FRIDAYS,
  H2,
  H4,
  H8,
  P2_ACTUAL_SECONDS,
  P2_BOUNDARY_DAY,
  P2_FULL_DAYS,
  P2_SHORT_DAY,
  P2_ZERO_DAY,
  P3_ACTUAL_SECONDS,
  P3_REST_DAY_WORKED,
  P3_REST_DAY_ZERO,
  P3_SECOND_REST_DAY_WORKED,
  P3_WORK_RECORDED,
  PERIOD,
  rosterSecondsFor,
  seedAttendanceRecordFixture,
  seedComparisonWorld,
  type ComparisonWorld,
} from '../../fixtures/p3/index.js'
import { truncateAll } from '../../setup.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * P3-T30 — `GET /api/attendance/roster-vs-actual` (T-14; spec §2.17, §4:458;
 * `grid.ts`'s `rosterVsActualQuerySchema` / `RosterVsActualResponse` are the contract).
 * The orchestrator's falsifier, written FIRST (PD-179, PD-214). Its sibling
 * `mismatch-three-way.spec.ts` owns T-13 and the month grain; this file owns the DAY grain.
 *
 * ## Where the red comes from
 *
 * The same router-miss 404 as the sibling: `attendance-grid.module.ts` registers no
 * controller for the route, and behind it `PgGridService.rosterVsActual()` throws
 * `owedBy('GridService.rosterVsActual', 'P3-T30')` (`grid.service.ts:62-66`).
 *
 * ## What this file is really guarding
 *
 *   1. **Two facing rows per contract, dense** (`RosterVsActualRow.days`: «one per day of the
 *      month, index 0 = day 1 — the same guarantee T-1's cells carry»). `roster_hours` is
 *      the day's `roster_seconds` (`'0'` on a rest day — the roster said zero, PD-226's
 *      form); `actual_hours` is the record's `payable_seconds`, and `null` = NO RECORD,
 *      distinct from a recorded zero (INV-7); `deviation` is `actual − roster` and `null`
 *      where there is no record — a man absent on a rostered day is NOT −8 h on this screen,
 *      he is a blank, which is what «a deviation that is not real» in the contract means.
 *   2. **The highlighted cell is the SERVER's verdict** at the constant band
 *      (`deviation_flagged`; the route has no slider — PD-311 rules
 *      `DEFAULT_MISMATCH_TOLERANCE_SECONDS`, echoed as `tolerance`), STRICTLY beyond: P2's
 *      day 8 (−6 h) is flagged, its day 9 (−4 h, EQUAL to the band) is not.
 *   3. **`kind` is `deriveDayKind`'s** (`grid-support.ts:162-171`, the tint T-1 uses): a
 *      Friday rest day is `جمعة`, a work day `عمل`, and a record on a rest day — P3's
 *      Friday — is `خارج الروستر` with `roster_hours: '0'`, `actual_hours: '8'` and a
 *      +8 h FLAGGED deviation. That is the JPMC case at day grain.
 *   4. **The level is the id named** (`level`, `department_id`/`person_id` on the
 *      response); `?person=` returns that person's contracts «whatever departments they do
 *      or do not name», with `department_id` on the ROW and `null` on the response.
 *   5. **INV-9**: `deviations_only` narrows ROWS to those with a flagged day (T-1's
 *      `exceptions_only` narrows rows, `grid.service.ts`'s `buildGroups`); `days` stay
 *      dense; `total_row_count`, `totals` and `column_totals` are over the full set.
 *      `column_totals.headcount` counts men with a non-zero record that day (T-1's footer).
 *   6. **The two tenancy shapes the sibling controller already documents**
 *      (`grid.controller.ts`): a department is a LIST filter — unknown or foreign answers an
 *      EMPTY response, never 404 — while a person is ONE addressed subject and answers 404
 *      in the envelope through `notFoundOn404` (`person-month`'s rule), never 403.
 *   7. **PD-294**: `deviations_only` arrives as the STRING `'true'`.
 *   8. **PD-243**: `job_no` is nullable — P3's row.
 *   9. **Permission**: `attendance.roster_mismatch.read` (`screens.ts:114`, PD-293).
 *
 * ## Pins, sourced
 *
 *   · `422 ValidationFailed` for naming both ids or neither — the schema's own
 *     `superRefine` («name exactly one of department … or person»); for `deviations_only=maybe`;
 *     for an unknown key (`strictObject`).
 *   · `404 NotFoundException` — `grid-support.ts`'s `notFoundOn404`, the envelope's `code`
 *     being the constructor name (`error-envelope.filter.ts:53`).
 *   · Row order: `person.name_ar`, then contract id (`grid.service.ts`'s `contractsQuery`).
 *   · `days_in_month` 31 for July; `date` = `yyyy-MM-dd`.
 */

function assertSanity(response: { status: number; text: string }, allowed: readonly number[]): void {
  expect(allowed, response.text).toContain(response.status)
  expect(response.status, "not a permission failure wearing this outcome's clothes (PD-164)").not.toBe(403)
  expect(response.status, 'a registered route that 500s is the scoped() trap unmet').not.toBe(500)
}

function wholeHours(seconds: number): string {
  const hours = seconds / 3600
  if (!Number.isInteger(hours)) throw new Error(`${seconds} s is not a whole number of hours`)
  return String(hours)
}

function url(params: Record<string, string>, period = PERIOD): string {
  const search = new URLSearchParams({ period, ...params })
  return `/api/attendance/roster-vs-actual?${search.toString()}`
}

const ROSTER_8H = rosterSecondsFor(8)

function dayOf(row: RosterVsActualRow, day: number): RosterVsActualDay {
  const entry = row.days[day - 1]
  if (!entry) throw new Error(`row ${row.employment_contract_id} has no day ${day}`)
  return entry
}

function rowOf(body: RosterVsActualResponse, contractId: string): RosterVsActualRow {
  const row = body.rows.find((candidate) => candidate.employment_contract_id === contractId)
  if (!row) throw new Error(`no row for ${contractId} in ${JSON.stringify(body.rows.map((r) => r.employment_contract_id))}`)
  return row
}

describe('GET /api/attendance/roster-vs-actual — P3-T30 (PD-179/PD-214; grid.ts rosterVsActualQuerySchema / RosterVsActualResponse)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('the department level', () => {
    let world: ComparisonWorld
    let body: RosterVsActualResponse

    beforeAll(async () => {
      // setup.ts:15-18: the harness truncates before each TEST, so a describe-level
      // `beforeAll` runs on whatever the PREVIOUS FILE left behind — and fixture ids are
      // deterministic (the P3-T30 lane found the collision, PD-190's shape). Sweep first.
      await truncateAll()
      world = await seedComparisonWorld()
      const { agent } = await app.asStaff()
      const response = await agent.get(url({ department: world.departmentA }))
      assertSanity(response, [200])
      body = response.body as RosterVsActualResponse
    })

    it('answers the department, its three contracts ordered by name, 31 dense days each, at the constant band, with a trace id', () => {
      expect(body).toMatchObject({
        level: 'department',
        department_id: world.departmentA,
        person_id: null,
        period: PERIOD,
        days_in_month: DAYS_IN_MONTH,
        tolerance: { seconds: DEFAULT_MISMATCH_TOLERANCE_SECONDS },
        total_row_count: 3,
      })
      expect(body.trace_id, 'every response carries a correlation id').toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
      const expectedOrder = [world.p1.id, world.p2.id, world.p6.id]
        .map((id) => ({ id, name: world.namesByContract.get(id) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((entry) => entry.id)
      expect(body.rows.map((row) => row.employment_contract_id)).toEqual(expectedOrder)
      for (const row of body.rows) {
        expect(row.days).toHaveLength(DAYS_IN_MONTH)
        row.days.forEach((day, index) => {
          expect(day.day, `${row.employment_contract_id} index ${index}`).toBe(index + 1)
          expect(day.date).toBe(dateOf(PERIOD, index + 1))
        })
        expect(row).toMatchObject({
          person_id: expect.any(String),
          site_id: world.org.siteId,
          department_id: world.departmentA,
          department_name_ar: world.departmentAName,
          name_ar: world.namesByContract.get(row.employment_contract_id),
          job_no: world.jobNoByContract.get(row.employment_contract_id) ?? null,
          attendance_type: world.p1.attendanceType,
          pattern_code: row.employment_contract_id === world.p6.id ? null : expect.any(String),
          pattern_name_ar: row.employment_contract_id === world.p6.id ? null : 'تغطية 2026-07',
        })
      }
      // P6: employed, never rostered, never recorded — 31 blanks against a zero roster.
      const bare = rowOf(body, world.p6.id)
      expect(bare.days.every((day) => day.roster_hours === '0' && day.actual_hours === null && day.deviation === null && !day.deviation_flagged)).toBe(true)
      expect(bare.totals).toEqual({ roster_hours: '0', actual_hours: '0', deviation: { seconds: 0 }, flagged_days: 0 })
    })

    it('P1 — every work day is 8 against 8 with a zero deviation; a Friday is `جمعة`, roster 0, NO record (null, not 0)', () => {
      const row = rowOf(body, world.p1.id)
      expect(dayOf(row, 1)).toEqual({
        day: 1,
        date: dateOf(PERIOD, 1),
        roster_hours: wholeHours(H8),
        actual_hours: wholeHours(H8),
        deviation: { seconds: 0 },
        kind: 'عمل',
        deviation_flagged: false,
      })
      for (const friday of FRIDAYS) {
        expect(dayOf(row, friday), `Friday ${friday}`).toEqual({
          day: friday,
          date: dateOf(PERIOD, friday),
          roster_hours: '0',
          actual_hours: null,
          deviation: null,
          kind: 'جمعة',
          deviation_flagged: false,
        })
      }
      expect(row.totals).toEqual({
        roster_hours: wholeHours(ROSTER_8H),
        actual_hours: wholeHours(ROSTER_8H),
        deviation: { seconds: 0 },
        flagged_days: 0,
      })
    })

    it('P2 — day 8 (−6 h) is flagged, day 9 (−4 h, the band exactly) is NOT, days 11 and 12 (no record) are blanks, and the row total counts one flagged day', () => {
      const row = rowOf(body, world.p2.id)
      expect(dayOf(row, P2_SHORT_DAY)).toEqual({
        day: P2_SHORT_DAY,
        date: dateOf(PERIOD, P2_SHORT_DAY),
        roster_hours: wholeHours(H8),
        actual_hours: wholeHours(H2),
        deviation: { seconds: H2 - H8 },
        kind: 'عمل',
        deviation_flagged: true,
      })
      expect(H8 - H4, 'sanity: the boundary day sits EXACTLY on the band').toBe(DEFAULT_MISMATCH_TOLERANCE_SECONDS)
      expect(dayOf(row, P2_BOUNDARY_DAY)).toMatchObject({
        actual_hours: wholeHours(H4),
        deviation: { seconds: H4 - H8 },
        deviation_flagged: false,
      })
      expect(dayOf(row, 11)).toEqual({
        day: 11,
        date: dateOf(PERIOD, 11),
        roster_hours: wholeHours(H8),
        actual_hours: null,
        deviation: null,
        kind: 'عمل',
        deviation_flagged: false,
      })
      for (const day of P2_FULL_DAYS) expect(dayOf(row, day).deviation).toEqual({ seconds: 0 })
      // PD-673 WS-G (migration 1157): a zero-second record is unrepresentable, so the day
      // that used to carry a RECORDED zero is now an unrecorded day — a blank, like day 11.
      expect(dayOf(row, P2_ZERO_DAY)).toEqual({
        day: P2_ZERO_DAY,
        date: dateOf(PERIOD, P2_ZERO_DAY),
        roster_hours: wholeHours(H8),
        actual_hours: null,
        deviation: null,
        kind: 'عمل',
        deviation_flagged: false,
      })
      expect(row.totals).toEqual({
        roster_hours: wholeHours(ROSTER_8H),
        actual_hours: wholeHours(P2_ACTUAL_SECONDS),
        deviation: { seconds: P2_ACTUAL_SECONDS - ROSTER_8H },
        flagged_days: 1,
      })
    })

    it('totals and column_totals are over the department (P6 adds nothing): day 8 has two men and 10 h against 16, day 11 one man and 8 against 16, day 12 one man (P2 unrecorded), a Friday nobody', () => {
      expect(body.totals).toEqual({
        roster_hours: wholeHours(2 * ROSTER_8H),
        actual_hours: wholeHours(ROSTER_8H + P2_ACTUAL_SECONDS),
        deviation: { seconds: P2_ACTUAL_SECONDS - ROSTER_8H },
        flagged_days: 1,
      })
      expect(body.column_totals).toHaveLength(DAYS_IN_MONTH)
      body.column_totals.forEach((column, index) => {
        expect(column.day).toBe(index + 1)
        expect(column.date).toBe(dateOf(PERIOD, index + 1))
      })
      expect(body.column_totals[P2_SHORT_DAY - 1]).toEqual({
        day: P2_SHORT_DAY,
        date: dateOf(PERIOD, P2_SHORT_DAY),
        roster_hours: wholeHours(2 * H8),
        actual_hours: wholeHours(H8 + H2),
        deviation: { seconds: H2 - H8 },
        headcount: 2,
      })
      expect(body.column_totals[11 - 1]).toEqual({
        day: 11,
        date: dateOf(PERIOD, 11),
        roster_hours: wholeHours(2 * H8),
        actual_hours: wholeHours(H8),
        deviation: { seconds: -H8 },
        headcount: 1,
      })
      // Day 12 has no P2 record (WS-G): one man, P1.
      expect(body.column_totals[P2_ZERO_DAY - 1]).toEqual({
        day: P2_ZERO_DAY,
        date: dateOf(PERIOD, P2_ZERO_DAY),
        roster_hours: wholeHours(2 * H8),
        actual_hours: wholeHours(H8),
        deviation: { seconds: -H8 },
        headcount: 1,
      })
      expect(body.column_totals[3 - 1]).toEqual({
        day: 3,
        date: dateOf(PERIOD, 3),
        roster_hours: '0',
        actual_hours: '0',
        deviation: { seconds: 0 },
        headcount: 0,
      })
    })
  })

  it('`?deviations_only=true` (a URL STRING, PD-294) keeps only the rows with a flagged day — days stay dense, total_row_count, totals and column_totals stay over the full set (INV-9)', async () => {
    const world = await seedComparisonWorld()
    const { agent } = await app.asStaff()
    const full = await agent.get(url({ department: world.departmentA }))
    assertSanity(full, [200])
    const narrowed = await agent.get(url({ department: world.departmentA, deviations_only: 'true' }))
    assertSanity(narrowed, [200])
    const fullBody = full.body as RosterVsActualResponse
    const body = narrowed.body as RosterVsActualResponse
    expect(body.rows.map((row) => row.employment_contract_id)).toEqual([world.p2.id])
    expect(body.rows[0]?.days).toHaveLength(DAYS_IN_MONTH)
    expect(body.total_row_count).toBe(3)
    expect(body.totals).toEqual(fullBody.totals)
    expect(body.column_totals).toEqual(fullBody.column_totals)
  })

  it('the employee level: `?person=` answers level person, the row carries its own department, the Friday worked is `خارج الروستر` with a flagged +8 h, and job_no is null (PD-243)', async () => {
    const world = await seedComparisonWorld()
    const { agent } = await app.asStaff()
    const response = await agent.get(url({ person: world.p3.personId }))
    assertSanity(response, [200])
    const body = response.body as RosterVsActualResponse
    expect(body).toMatchObject({
      level: 'person',
      department_id: null,
      person_id: world.p3.personId,
      period: PERIOD,
      days_in_month: DAYS_IN_MONTH,
      tolerance: { seconds: DEFAULT_MISMATCH_TOLERANCE_SECONDS },
      total_row_count: 1,
    })
    expect(body.rows).toHaveLength(1)
    const row = rowOf(body, world.p3.id)
    expect(row).toMatchObject({
      person_id: world.p3.personId,
      job_no: null,
      site_id: world.org.siteId,
      department_id: world.departmentB,
      department_name_ar: world.departmentBName,
    })
    expect(dayOf(row, P3_REST_DAY_WORKED)).toEqual({
      day: P3_REST_DAY_WORKED,
      date: dateOf(PERIOD, P3_REST_DAY_WORKED),
      roster_hours: '0',
      actual_hours: wholeHours(H8),
      deviation: { seconds: H8 },
      kind: 'خارج الروستر',
      deviation_flagged: true,
    })
    for (const day of P3_WORK_RECORDED) {
      expect(dayOf(row, day)).toMatchObject({ roster_hours: wholeHours(H8), actual_hours: wholeHours(H8), deviation: { seconds: 0 }, kind: 'عمل' })
    }
    expect(dayOf(row, P3_SECOND_REST_DAY_WORKED), 'the second Friday worked').toMatchObject({ kind: 'خارج الروستر', actual_hours: wholeHours(H8), deviation: { seconds: H8 }, deviation_flagged: true })
    expect(dayOf(row, P3_REST_DAY_ZERO), 'an unrecorded rest day (WS-G: no zero records): a blank Friday, not flagged').toMatchObject({ kind: 'جمعة', roster_hours: '0', actual_hours: null, deviation: null, deviation_flagged: false })
    expect(dayOf(row, 24), 'a Friday NOT worked is still a Friday').toMatchObject({ kind: 'جمعة', actual_hours: null, deviation: null })
    expect(row.totals).toEqual({
      roster_hours: wholeHours(ROSTER_8H),
      actual_hours: wholeHours(P3_ACTUAL_SECONDS),
      deviation: { seconds: P3_ACTUAL_SECONDS - ROSTER_8H },
      flagged_days: 2,
    })
    expect(body.totals).toEqual(row.totals)
    expect(body.column_totals[P3_REST_DAY_WORKED - 1]).toEqual({
      day: P3_REST_DAY_WORKED,
      date: dateOf(PERIOD, P3_REST_DAY_WORKED),
      roster_hours: '0',
      actual_hours: wholeHours(H8),
      deviation: { seconds: H8 },
      headcount: 1,
    })
  })

  it('column_totals.headcount counts MEN, not contracts: one man on two contracts in the department, both recorded that day, is ONE head — T-1’s footer (grid.service.ts:279-290; grid.ts «Men present that day»)', async () => {
    await truncateAll()
    const org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 9 })
    const lookups = await seedLookupsFixture()
    const first = await seedContractFixture({ n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId })
    // 0103:175-177 — same site, same department, DIFFERENT title is legal and common.
    const second = await seedContractFixture({
      n: 2,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[1],
    })
    await seedRosterCoverFixture({ contractIds: [first.id, second.id], period: PERIOD, hours: 8, restWeekdays: [5] })
    for (const contractId of [first.id, second.id]) {
      await seedAttendanceRecordFixture({
        employmentContractId: contractId,
        departmentId: org.openDepartmentId,
        entryDate: dateOf(PERIOD, 1),
        deviceSeconds: H8,
        payableSeconds: H8,
      })
    }
    const { agent } = await app.asStaff()
    const response = await agent.get(url({ department: org.openDepartmentId }))
    assertSanity(response, [200])
    const body = response.body as RosterVsActualResponse
    expect(body.total_row_count, 'two contracts are two ROWS').toBe(2)
    expect(body.column_totals[0]?.headcount, 'but one MAN is one head').toBe(1)
    expect(body.column_totals[0]?.actual_hours).toBe(wholeHours(2 * H8))
    const grid = await agent.get(`/api/attendance/grid?department=${org.openDepartmentId}&period=${PERIOD}`)
    expect(grid.status, grid.text).toBe(200)
    expect(body.column_totals[0]?.headcount, "T-1's footer is the reference").toBe(
      (grid.body as { column_totals: { headcount: number }[] }).column_totals[0]?.headcount,
    )
  })

  it('naming both ids, neither, deviations_only=maybe, an unknown key or a bad period is 422 ValidationFailed', async () => {
    const world = await seedComparisonWorld()
    const { agent } = await app.asStaff()
    const bad: { params: Record<string, string>; period?: string }[] = [
      { params: { department: world.departmentA, person: world.p1.personId } },
      { params: {} },
      { params: { department: world.departmentA, deviations_only: 'maybe' } },
      { params: { department: world.departmentA, exceptions_only: 'true' } },
      { params: { department: world.departmentA }, period: '2026-7' },
    ]
    for (const { params, period } of bad) {
      const response = await agent.get(url(params, period))
      expect(response.status, JSON.stringify(params) + ' ' + response.text).toBe(422)
      expect((response.body as ErrorEnvelope).code, JSON.stringify(params)).toBe('ValidationFailed')
    }
  })

  it('an unknown department is an EMPTY department-level response (a list filter); an unknown person is 404 in the envelope (one addressed subject) — grid.controller.ts’s two shapes', async () => {
    await seedComparisonWorld()
    const { agent } = await app.asStaff()

    const noDepartment = await agent.get(url({ department: 'DEPT-T30-NOBODY' }))
    assertSanity(noDepartment, [200])
    const empty = noDepartment.body as RosterVsActualResponse
    expect(empty).toMatchObject({ level: 'department', department_id: 'DEPT-T30-NOBODY', rows: [], total_row_count: 0 })
    expect(empty.totals).toEqual({ roster_hours: '0', actual_hours: '0', deviation: { seconds: 0 }, flagged_days: 0 })
    expect(empty.column_totals).toHaveLength(DAYS_IN_MONTH)
    expect(empty.column_totals[0]).toEqual({
      day: 1,
      date: dateOf(PERIOD, 1),
      roster_hours: '0',
      actual_hours: '0',
      deviation: { seconds: 0 },
      headcount: 0,
    })

    const noPerson = await agent.get(url({ person: 'PERSON-T30-NOBODY' }))
    expect(noPerson.status, noPerson.text).toBe(404)
    expect((noPerson.body as ErrorEnvelope).code).toBe('NotFoundException')
  })

  it('is behind attendance.roster_mismatch.read (screens.ts:114, PD-293): the code alone is 200; attendance_record.read alone, or nothing, is 403', async () => {
    const world = await seedComparisonWorld()
    const holder = await app.asStaffWith(['attendance.roster_mismatch.read'])
    const ok = await holder.agent.get(url({ department: world.departmentA }))
    expect(ok.status, ok.text).toBe(200)

    const gridOnly = await app.asStaffWith(['attendance.attendance_record.read'])
    const refusedGrid = await gridOnly.agent.get(url({ department: world.departmentA }))
    expect(refusedGrid.status, refusedGrid.text).toBe(403)

    const nobody = await app.asStaffWith([])
    const refused = await nobody.agent.get(url({ person: world.p1.personId }))
    expect(refused.status, refused.text).toBe(403)
  })

  it('a session in a SECOND legal entity: the first entity’s department answers EMPTY, its person answers 404 in the envelope — never 403, never a row (tenancy probe, ORCHESTRATION §2.5 A)', async () => {
    let second: SecondLegalEntity | null = null
    try {
      second = await seedSecondLegalEntity()
      const world = await seedComparisonWorld()

      // POSITIVE CONTROLS FIRST.
      const own = await app.asStaff()
      const controlDepartment = await own.agent.get(url({ department: world.departmentA }))
      assertSanity(controlDepartment, [200])
      expect((controlDepartment.body as RosterVsActualResponse).total_row_count).toBe(3)
      const controlPerson = await own.agent.get(url({ person: world.p3.personId }))
      assertSanity(controlPerson, [200])

      const foreign = await app.asStaffOf(second.id)
      const department = await foreign.agent.get(url({ department: world.departmentA }))
      expect(department.status, department.text).toBe(200)
      const body = department.body as RosterVsActualResponse
      expect(body.rows).toEqual([])
      expect(body.total_row_count).toBe(0)
      expect(body.totals.roster_hours, 'no foreign roster leaks into a total').toBe('0')
      expect(body.column_totals.every((column) => column.headcount === 0 && column.actual_hours === '0')).toBe(true)

      const person = await foreign.agent.get(url({ person: world.p3.personId }))
      expect(person.status, person.text).toBe(404)
      expect((person.body as ErrorEnvelope).code).toBe('NotFoundException')
    } finally {
      await second?.cleanup()
    }
  })
})
