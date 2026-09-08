import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
  type ContractFixture,
  type OrgFixture,
} from '../p1/index.js'
import {
  dateOf,
  seedDeclarationFixture,
  seedDepartmentFixture,
  seedRosterCoverFixture,
} from '../p2/index.js'
import { ownerPool } from '../../setup.js'
import { seedAttendanceMonthFixture, seedAttendanceRecordFixture } from './attendance-records.js'

/**
 * The world P3-T30's two falsifiers read — `GET /attendance/mismatch` (T-13) and
 * `GET /attendance/roster-vs-actual` (T-14), spec §2.17. ONE builder, so the two files
 * agree about every number and neither re-derives a golden from the other's response.
 *
 * ## Five contracts, chosen so every branch of the contract has a row that reaches it
 *
 *   · **P1** — site 1, department A, 8 h × 26 work days (Fridays rest), 8 h recorded on every
 *     work day. Actual = roster EXACTLY, so `deviation_vs_roster` is 0 — and the department's
 *     client declaration (`2 × "8*1" × 31 days`, apportioned over the department's two
 *     contracts) is 248 h against a 208 h pattern, so `deviation_vs_declared` is −40 h.
 *     P1 is the row that proves «two of the three gaps are findings» (`grid.ts`'s T-13
 *     header): within the roster band, beyond the declared band, `beyond_tolerance: true`.
 *   · **P2** — same cover; 8 h on days 1, 2, 4, 5, 6, 7, then TWO HOURS on day 8, FOUR on
 *     day 9, a RECORDED ZERO on day 12, nothing else. Day 8 deviates by −6 h (beyond a 4 h
 *     band), day 9 by −4 h EXACTLY (the boundary: NOT beyond under `>`), day 12 is `"0"`
 *     against 8 (a recorded zero: −8 h, flagged, and NOT a head in the column footer), and
 *     every other day carries no record at all (`deviation: null`, never −8 h — INV-7). P2 also carries the one OPEN `roster_mismatch`
 *     queue item the fixture seeds, so `review_queue_item_id` has a row that is not null.
 *   · **P3** — site 1, department B (no declaration → `declared_hours: null`); 8 h on days 1
 *     and 2, and 8 h on **Fridays 3 and 10 July, pattern rest days**, accepted out of roster —
 *     the JPMC case, `rest_days_worked: [3, 10]` (the 10th is seeded AFTER the 3rd, so the
 *     order is the route's, not the write order's) — plus a RECORDED ZERO on Friday 17, which
 *     is not a day worked. Its person carries NO `master_job_number` (PD-243: `job_no: null`).
 *   · **P4** — site 2 (`seedOrgFixture({ n: 2 })`), 12 h cover, 12 h recorded every work
 *     day: an exact row on a SECOND site, so the per-site rollup has two rows and one of them
 *     has `mismatch_count: 0`.
 *   · **P5** — site 1, NO department (`employment_contract.department_id IS NULL`), no roster,
 *     no records. In scope (a contract of the entity employed in the period), and the row
 *     that reaches `department_id: null` / `department_name_ar: null` (PD-309's kin).
 *   · **P6** — site 1, department A, NO pattern assignment, no records: the third head of
 *     department A's declaration. PD-313's divisor is the department's EMPLOYED contracts
 *     (the row population's own predicate), so P6 counts and the share is a third —
 *     `variance.ts`'s assignment-based `employed_heads` would not count him (review A).
 *
 * P2's boundary day writes `device_seconds` ≠ `payable_seconds` (8 h read, 4 h payable), so
 * «actual is Σ `payable_seconds`, never `device_seconds`» has a row that can fail it.
 *
 * ## Every golden is a closed-form number of the inputs above
 *
 * `rosterSecondsFor(hours)` = `hours × 3600 × WORK_DAYS.length`; `DECLARED_PER_CONTRACT` =
 * `2 heads × 8 h × 3600 × 31 days ÷ 2 contracts` (`variance.ts`'s own formula, then the
 * even apportionment PD-312 rules); the actuals are sums of the seconds the fixture wrote.
 * Nothing here calls the service under test (CONVENTIONS §5).
 */

/** `p2/index.ts`'s `JULY`, as a literal: `p2/index.ts` imports this barrel, so a spec that
 *  loads p2 first would capture `JULY` before it is initialised (a circular ESM import). */
export const PERIOD = '2026-07'
export const DAYS_IN_MONTH = 31
/** ISO weekday 5. 2026-07-03, -10, -17, -24, -31 are Fridays. */
export const FRIDAYS = [3, 10, 17, 24, 31] as const
export const WORK_DAYS: readonly number[] = Array.from({ length: DAYS_IN_MONTH }, (_, i) => i + 1).filter(
  (day) => !(FRIDAYS as readonly number[]).includes(day),
)

export const H8 = 8 * 3600
export const H12 = 12 * 3600
export const H2 = 2 * 3600
export const H4 = 4 * 3600

/** What an `hours`-per-work-day cover demands over the month, Fridays resting. */
export function rosterSecondsFor(hours: number): number {
  return hours * 3600 * WORK_DAYS.length
}

/** P2's recorded days: six full days, one two-hour day, one four-hour day. */
export const P2_FULL_DAYS = [1, 2, 4, 5, 6, 7] as const
export const P2_SHORT_DAY = 8
export const P2_BOUNDARY_DAY = 9
/** A recorded ZERO (INV-7: `"0"`, not `null`) — adds nothing to the actual. */
export const P2_ZERO_DAY = 12
export const P2_ACTUAL_SECONDS = P2_FULL_DAYS.length * H8 + H2 + H4
/** What the DEVICE read for P2 — the boundary day's device read is 8 h against 4 h payable. */
export const P2_DEVICE_SECONDS = P2_FULL_DAYS.length * H8 + H2 + H8

/** P3's recorded days: two work days, two Fridays worked, one Friday with a recorded zero. */
export const P3_WORK_RECORDED = [1, 2] as const
export const P3_REST_DAY_WORKED = 3
export const P3_SECOND_REST_DAY_WORKED = 10
export const P3_REST_DAY_ZERO = 17
export const P3_ACTUAL_SECONDS = P3_WORK_RECORDED.length * H8 + 2 * H8

/** Department A's declaration: two heads on `"8*1"` for the whole month, `variance.ts`'s
 *  `heads × duty × 3600 × days`, apportioned evenly over A's two contracts (P1, P2). */
export const DECLARED_HEADS = 2
export const DECLARED_DUTY = '8*1'
export const DECLARED_DEPARTMENT_SECONDS = DECLARED_HEADS * 8 * 3600 * DAYS_IN_MONTH
/** P1, P2 and the assignment-less P6 (PD-313: employed, not rostered). */
export const DEPARTMENT_A_CONTRACTS = 3
export const DECLARED_PER_CONTRACT = Math.trunc(DECLARED_DEPARTMENT_SECONDS / DEPARTMENT_A_CONTRACTS)

export type ComparisonWorld = {
  org: OrgFixture
  siteTwo: OrgFixture
  departmentA: string
  departmentB: string
  /** Read back off the `department` row, so a name pin is the fixture's, not the route's. */
  departmentAName: string
  departmentBName: string
  siteOneName: string
  siteTwoName: string
  p1: ContractFixture
  p2: ContractFixture
  p3: ContractFixture
  p4: ContractFixture
  p5: ContractFixture
  p6: ContractFixture
  /** `person.name_ar` per contract id — for the ordering pin. */
  namesByContract: Map<string, string>
  jobNoByContract: Map<string, string | null>
}

export async function seedComparisonWorld(): Promise<ComparisonWorld> {
  const org = await seedOrgFixture()
  const siteTwo = await seedOrgFixture({ n: 2 })
  const departmentA = org.openDepartmentId
  const departmentB = (await seedDepartmentFixture({ n: 1, siteId: org.siteId })).id

  const p1 = await seedContractFixture({ n: 1, siteId: org.siteId, departmentId: departmentA })
  const p2 = await seedContractFixture({ n: 2, siteId: org.siteId, departmentId: departmentA })
  const jobless = await seedPersonFixture({ n: 3, masterJobNumber: null })
  const p3 = await seedContractFixture({
    n: 3,
    personId: jobless.id,
    siteId: org.siteId,
    departmentId: departmentB,
  })
  const p4 = await seedContractFixture({
    n: 4,
    siteId: siteTwo.siteId,
    departmentId: siteTwo.openDepartmentId,
  })
  const p5 = await seedContractFixture({ n: 5, siteId: org.siteId, departmentId: null })
  const p6 = await seedContractFixture({ n: 6, siteId: org.siteId, departmentId: departmentA })

  // The roster: PD-137's mandatory cover, Fridays resting. Site 2 is a 12-hour cover.
  await seedRosterCoverFixture({
    contractIds: [p1.id, p2.id, p3.id],
    period: PERIOD,
    hours: 8,
    restWeekdays: [5],
  })
  await seedRosterCoverFixture({
    contractIds: [p4.id],
    period: PERIOD,
    hours: 12,
    restWeekdays: [5],
    siteId: siteTwo.siteId,
  })

  // The actuals. P1 and P4: exact months, one statement each.
  await seedAttendanceMonthFixture({ contractIds: [p1.id], period: PERIOD, secondsPerDay: H8, days: WORK_DAYS })
  await seedAttendanceMonthFixture({ contractIds: [p4.id], period: PERIOD, secondsPerDay: H12, days: WORK_DAYS })
  // P2: six full days, then the short day and the boundary day.
  await seedAttendanceMonthFixture({
    contractIds: [p2.id],
    period: PERIOD,
    secondsPerDay: H8,
    days: [...P2_FULL_DAYS],
  })
  await seedAttendanceRecordFixture({
    employmentContractId: p2.id,
    departmentId: departmentA,
    entryDate: dateOf(PERIOD, P2_SHORT_DAY),
    deviceSeconds: H2,
    payableSeconds: H2,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: p2.id,
    departmentId: departmentA,
    entryDate: dateOf(PERIOD, P2_BOUNDARY_DAY),
    // The one row where the machine and the payable layer DISAGREE (c8's hierarchy).
    deviceSeconds: H8,
    payableSeconds: H4,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: p2.id,
    departmentId: departmentA,
    entryDate: dateOf(PERIOD, P2_ZERO_DAY),
    deviceSeconds: 0,
    payableSeconds: 0,
  })
  // P3: two work days and the Friday, accepted out of roster.
  for (const day of P3_WORK_RECORDED) {
    const record = await seedAttendanceRecordFixture({
      employmentContractId: p3.id,
      departmentId: departmentB,
      entryDate: dateOf(PERIOD, day),
      deviceSeconds: H8,
      payableSeconds: H8,
    })
    if (record.outOfRoster) throw new Error(`comparison world: P3 day ${day} came back out of roster — no cover?`)
  }
  const friday = await seedAttendanceRecordFixture({
    employmentContractId: p3.id,
    departmentId: departmentB,
    entryDate: dateOf(PERIOD, P3_REST_DAY_WORKED),
    deviceSeconds: H8,
    payableSeconds: H8,
    acceptOutOfRoster: true,
  })
  if (!friday.outOfRoster || !friday.outOfRosterAccepted) {
    throw new Error('comparison world: the Friday record is not an accepted out-of-roster day')
  }
  await seedAttendanceRecordFixture({
    employmentContractId: p3.id,
    departmentId: departmentB,
    entryDate: dateOf(PERIOD, P3_SECOND_REST_DAY_WORKED),
    deviceSeconds: H8,
    payableSeconds: H8,
    acceptOutOfRoster: true,
  })
  await seedAttendanceRecordFixture({
    employmentContractId: p3.id,
    departmentId: departmentB,
    entryDate: dateOf(PERIOD, P3_REST_DAY_ZERO),
    deviceSeconds: 0,
    payableSeconds: 0,
  })

  // The client's declaration for department A only.
  await seedDeclarationFixture({
    commercialContractId: org.commercialContractId,
    departmentId: departmentA,
    period: PERIOD,
    rows: [{ declaredShiftCode: 'T30-A', dutyString: DECLARED_DUTY, declaredHeadcount: DECLARED_HEADS }],
  })

  const names = await ownerPool().query<{ id: string; name_ar: string; job_no: string | null }>(
    `SELECT ec.id, p.name_ar, p.master_job_number AS job_no
       FROM employment_contract ec JOIN person p ON p.id = ec.person_id
      WHERE ec.id = ANY($1::text[])`,
    [[p1.id, p2.id, p3.id, p4.id, p5.id, p6.id]],
  )
  const namesByContract = new Map(names.rows.map((row) => [row.id, row.name_ar]))
  const jobNoByContract = new Map(names.rows.map((row) => [row.id, row.job_no]))
  const departments = await ownerPool().query<{ id: string; name_ar: string }>(
    'SELECT id, name_ar FROM department WHERE id = ANY($1::text[])',
    [[departmentA, departmentB]],
  )
  const sites = await ownerPool().query<{ id: string; name_ar: string }>(
    'SELECT id, name_ar FROM site WHERE id = ANY($1::text[])',
    [[org.siteId, siteTwo.siteId]],
  )
  const nameOf = (rows: { id: string; name_ar: string }[], id: string): string => {
    const row = rows.find((candidate) => candidate.id === id)
    if (!row) throw new Error(`comparison world: no name for ${id}`)
    return row.name_ar
  }

  return {
    org,
    siteTwo,
    departmentA,
    departmentB,
    departmentAName: nameOf(departments.rows, departmentA),
    departmentBName: nameOf(departments.rows, departmentB),
    siteOneName: nameOf(sites.rows, org.siteId),
    siteTwoName: nameOf(sites.rows, siteTwo.siteId),
    p1,
    p2,
    p3,
    p4,
    p5,
    p6,
    namesByContract,
    jobNoByContract,
  }
}
