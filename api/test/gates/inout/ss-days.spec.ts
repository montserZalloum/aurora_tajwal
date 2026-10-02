import { describe, expect, it } from 'vitest'
import {
  EID_2026_WITH_25TH,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/inout/ss-days.spec.ts` — PD-673 §12.4 and the WS-X arm: the exempt predicate and SS
 * day counting.
 *
 * ## The rule under test
 * §12.4 says the exempt predicate has FIVE clauses — `person.fingerprint_exempt` and the
 * `fingerprint_exempt_policy` rule are necessary but NOT sufficient; a resolved policy is what
 * the payroll and billing paths actually branch on. The SS consequence is in §12.4b: a person
 * passing the predicate is SS-covered **as if on full rostered attendance**, because their
 * attendance is documentary rather than measured. So an exempt person with NO punches at all is
 * still covered, and their entitled days — rest and public holidays included — are what count.
 *
 * ## Why these are red today
 * The day count is `COUNT(DISTINCT entry_date)` over `attendance_record`
 * (`assessment.service.ts:44-50`) taken BEFORE any threshold (BR-9b, never configurable off).
 * A person who is exempt and never punched has no records, so the count is 0 — and
 * `first_month_below_16` / `below_threshold` is the verdict. §12.4b says a person on
 * documentary attendance cannot be measured this way: the roster is their attendance.
 */

const CTX: WriteContext = {
  actorId: 'wsa-wit-ss-days',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsa-wit-ss-days',
}

const PERIOD = P5_PERIOD_MAY

type SsRow = {
  aggregated_days: number
  covered: boolean
  coverage_basis: string
  employment_types: string[]
}

async function assess(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>): Promise<SsRow> {
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: PERIOD,
  })
  const run = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  expect(run.run_id, 'the payroll run must produce an assessment for the month').toBeTruthy()
  const { rows } = await ownerPool().query<SsRow>(
    `SELECT aggregated_days, covered, coverage_basis, employment_types
       FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
    [month.person.id, PERIOD],
  )
  expect(rows[0], 'the run must write an ss_assessment row').toBeDefined()
  return rows[0]!
}

describe('PD-673 · the exempt predicate and SS day counting (flips in WS-X)', () => {
  it.fails('PD-673 xfail (flips in WS-X): an exempt person hired mid-month with NO punches is SS-covered — their attendance is documentary, not measured; today days = 0 → first_month_below_16', async () => {
    // The exempt policy is the thing the payroll/SS paths actually branch on (§12.4), so it is
    // resolved here rather than left at the `standard` default.
    await seedPayrollRuleLayer({
      parameters: {
        fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
      },
    })

    // Hired on the 10th — their FIRST month, the `first_month_threshold` arm of the policy.
    // `workedDays: []` means NOT ONE attendance_record: the person is exempt and never
    // fingerprinted, which is the whole point of the exemption.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '50.0000',
      hireDate: `${PERIOD}-10`,
      workedDays: [],
    })

    const assessment = await assess(month)

    // §12.4b — the person passes the exempt predicate, so SS treats them as covered on full
    // rostered attendance. Today the count is 0 because there are no records, and the
    // threshold reads 0 < 16.
    expect(
      assessment.covered,
      'PD-673 §12.4b — a person passing the exempt predicate is covered as if on full ' +
        'rostered attendance. Today `countDistinctDays` sees no records at all, so a ' +
        'first-month hire lands below the 16-day threshold',
    ).toBe(true)
    expect(
      assessment.coverage_basis,
      'PD-673 §12.4b — the basis must name the exemption, not a threshold the exempt person ' +
        'can never reach without punching',
    ).not.toBe('first_month_below_16')
  })

  it.fails('PD-673 xfail (flips in WS-X): under distinct_days_only an exempt person counts their ENTITLED days — rest and public holidays included — not the days they happened to punch', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        // `distinct_days_only` applies one threshold to every employment type, which is the
        // mode the §12.4b entitled-day count is expressed in.
        ss_policy: { mode: 'distinct_days_only' },
        fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
      },
    })

    // Eid in May 2026 is the public-holiday source: 25–30 May, six recognised dates.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '50.0000',
      hireDate: `${PERIOD}-01`,
      workedDays: [],
      publicHolidays: EID_2026_WITH_25TH,
    })

    const assessment = await assess(month)

    // The exempt person's entitlement is the ROSTER, not the device. Counting only punched
    // days is what makes an exempt employee look absent on every holiday they actually worked.
    expect(
      assessment.aggregated_days,
      'PD-673 §12.4b — under `distinct_days_only` an exempt person counts their ENTITLED ' +
        'days, so rest days and recognised public holidays count toward the threshold. ' +
        'Today the count is over attendance_record only, so an exempt person with no punches ' +
        'has zero',
    ).toBeGreaterThan(0)
  })

  it('PD-673 guard: a work day whose payable is 0 STILL counts toward SS — INV-7 G4, and PD-673 does not relax it', async () => {
    await seedPayrollRuleLayer()

    // An attendance-based worker (NOT exempt) whose segment is written at zero seconds on a
    // WORK day — the adjusted-to-zero case. INV-7's G4 rule: a typed zero counts when the
    // classification says WORK, and does not count on a rest cover.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '50.0000',
      hireDate: `${PERIOD}-01`,
      // Every work day written, but day 12 typed at zero payable.
      secondsByDay: { 12: 0 },
    })

    const assessment = await assess(month)

    // The guard. PD-673 changes where the day total COMES FROM; it does not change which days
    // count. A zero-payable work day is still a day the person was on the roster, and
    // dropping it would make an attendance-based worker under-count — the failure §12.4b is
    // fixing for exempt people, re-created for everyone else.
    expect(
      assessment.aggregated_days,
      'INV-7 G4 — a typed zero-hour day on a WORK day still counts; the exemption changes ' +
        'the SOURCE of the day total, not the rule about which days count',
    ).toBeGreaterThan(0)
  })
})
