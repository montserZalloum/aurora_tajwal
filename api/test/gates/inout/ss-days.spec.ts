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
 * `gates/inout/ss-days.spec.ts` — PD-673 §12.3, `ssDayCount` and the exempt predicate.
 *
 * ## The rule under test
 * The exempt predicate is THREE clauses, dated and per contract (§12.0 / R9 / OD-6):
 *   1. `person.fingerprint_exempt`;
 *   2. `employment_contract.pay_rate_kind = 'monthly'`;
 *   3. the `fingerprint_exempt_policy` RESOLVED ON THAT DATE is `fixed_salary_no_premiums`.
 *
 * A person passing it is SS-covered **as if on full rostered attendance**, because their
 * attendance is documentary rather than measured (§12.3b): every employed day, rest days and
 * public holidays included, EXCEPT unpaid leave — counted from day-facts, not from records.
 *
 * ## Why the exempt cases are the ones that were red
 * The day count was `COUNT(DISTINCT entry_date)` over `attendance_record`. An exempt person
 * who is never fingerprinted has no records, so the count is 0 and the threshold arm
 * (`first_month_below_16` / `below_threshold`) is the verdict — the exempt person is not
 * covered in their first month, and under `distinct_days_only` they never are.
 *
 * ## SCENARIO RE-BASING (WS-X1, orchestrator ruling 1)
 * These cases originally seeded a `يوميات`/daily contract and NO person flag, which under
 * the decided predicate fails TWO of the three clauses: that person is a CONFIGURATION
 * CONFLICT (OD-6, §12.0), explicitly attendance-based, not exempt. The witnesses asserted an
 * exempt outcome for a person the product deliberately does not exempt. Their scenario is
 * re-based here onto a genuinely exempt person — `monthly` pay, the person flag set, the fixed
 * policy resolved — and the ASSERTED OUTCOMES are unchanged. Guard (d) below pins the other
 * half of the ruling: a configuration conflict keeps today's attendance-based count.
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

/** All three clauses of §12.0: the person flag, a monthly pay rate, the fixed policy. */
const EXEMPT_RULES = {
  fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
} as const

describe('PD-673 §12.3 · the exempt predicate and SS day counting', () => {
  it('PD-673 §12.3b: an exempt person hired mid-month with NO punches is SS-covered — their attendance is documentary, not measured', async () => {
    // The exempt policy is what the payroll/SS paths branch on, so it is resolved here rather
    // than left at the `standard` default.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })

    // Hired on the 10th — their FIRST month, the `first_month_threshold` arm of the policy.
    // `workedDays: []` means NOT ONE attendance_record: the person is exempt and never
    // fingerprinted, which is the whole point of the exemption. `شهري`/monthly + the person
    // flag are the other two clauses.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      fingerprintExempt: true,
      hireDate: `${PERIOD}-10`,
      workedDays: [],
    })

    const assessment = await assess(month)

    // §12.3b — the person passes the exempt predicate, so SS treats them as covered on full
    // rostered attendance. Under the old record count the number is 0, because there are no
    // records, and the threshold reads 0 < 16.
    expect(
      assessment.covered,
      'PD-673 §12.3b — a person passing the exempt predicate is covered as if on full ' +
        'rostered attendance. Their entitled days come from day-facts, not from ' +
        '`attendance_record`, so a first-month hire with no punches is no longer 0 < 16',
    ).toBe(true)
    expect(
      assessment.coverage_basis,
      'PD-673 §12.3b — the basis must name the exemption, not a threshold the exempt person ' +
        'can never reach without punching',
    ).not.toBe('first_month_below_16')
  })

  it('PD-673 §12.3b: under distinct_days_only an exempt person counts their ENTITLED days — rest and public holidays included — not the days they happened to punch', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        // `distinct_days_only` applies one threshold to every employment type, which is the
        // mode the §12.3b entitled-day count is expressed in.
        ss_policy: { mode: 'distinct_days_only' },
        ...EXEMPT_RULES,
      },
    })

    // Eid in May 2026 is the public-holiday source: 25–30 May, six recognised dates.
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      fingerprintExempt: true,
      hireDate: `${PERIOD}-01`,
      workedDays: [],
      publicHolidays: EID_2026_WITH_25TH,
    })

    const assessment = await assess(month)

    // The exempt person's entitlement is the ROSTER, not the device. Counting only punched
    // days is what makes an exempt employee look absent on every holiday they actually worked.
    expect(
      assessment.aggregated_days,
      'PD-673 §12.3b — under `distinct_days_only` an exempt person counts their ENTITLED ' +
        'days, so rest days and recognised public holidays count toward the threshold. ' +
        'Counting only attendance_record gives an exempt person with no punches zero',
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
      // Every work day written, but day 12 reduced to nothing.
      //
      // PD-673 R10: `secondsByDay: { 12: 0 }` is no longer a shape that exists. It asked for a
      // STORED ZERO — a record whose payable is 0 and which is therefore attendance — and
      // `attendance_record_has_effective_segment` (1150) refuses exactly that row at COMMIT,
      // because zero seconds is not a segment and a typed zero is not attendance. The case is
      // unchanged and so is the assertion: a worked day reduced to nothing still counts
      // toward SS. What changed is the SPELLING — R10's reduced day, which is a real 8 h
      // segment folded to a 0 payable — instead of a zero-length one. `zeroSecondDays` is the
      // fixture's name for that shape, not a claim that the day has no hours.
      zeroSecondDays: [12],
    })

    const assessment = await assess(month)

    // The guard. PD-673 changes where the day total COMES FROM; it does not change which days
    // count. A zero-payable work day is still a day the person was on the roster, and
    // dropping it would make an attendance-based worker under-count — the failure §12.3b is
    // fixing for exempt people, re-created for everyone else.
    expect(
      assessment.aggregated_days,
      'INV-7 G4 — a typed zero-hour day on a WORK day still counts; the exemption changes ' +
        'the SOURCE of the day total, not the rule about which days count',
    ).toBeGreaterThan(0)
  })

  it('PD-673 §12.0 guard: a CONFIGURATION CONFLICT (day-rate, unflagged) keeps today\'s attendance-based count — the predicate exempts nobody whose pay depends on time', async () => {
    // The other half of the re-basing ruling. This person has the FIXED policy in effect but
    // holds a `يوميات`/daily contract and carries no person flag, so they fail clause 1 and
    // clause 2 and are a configuration conflict (OD-6): attendance-based until corrected.
    // They must NOT be counted by the exempt half — their SS days still come from records.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })

    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '50.0000',
      hireDate: `${PERIOD}-01`,
      workedDays: [],
    })

    const assessment = await assess(month)

    expect(
      assessment.aggregated_days,
      'PD-673 §12.0 — the exempt half counts only contracts that PASS the predicate. A ' +
        'day-rate unflagged person fails it twice over, so their count stays the record ' +
        'count: zero punches, zero days. Letting the fixed policy alone exempt them would ' +
        'invent SS days for a person whose pay is daily',
    ).toBe(0)
    expect(assessment.covered).toBe(false)
  })
  it('PD-673 §12.3: an exempt person WITH attendance records counts each date once — the halves are a union, never a sum', async () => {
    // Regression (orchestrator, WS-X2 review): ssDayCount added the record-rule count to the
    // exempt half, so a month of 31 employed days plus a few records read > 31 and the
    // ss_assessment_aggregated_days CHECK (0..31) aborted the run.
    await seedPayrollRuleLayer({ parameters: EXEMPT_RULES })
    const month = await seedPayrollMonthFixture({
      period: PERIOD,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      fingerprintExempt: true,
      hireDate: `${PERIOD}-01`,
      workedDays: [3, 4, 5],
    })

    const assessment = await assess(month)

    expect(assessment.aggregated_days, 'every employed May date, each counted once').toBe(31)
    expect(assessment.covered).toBe(true)
  })
})
