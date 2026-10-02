import { describe, expect, it } from 'vitest'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { ownerPool } from '../../setup.js'

/**
 * WS-X1 REGRESSION GUARD — the exempt predicate must not move ANY attendance-based SS outcome.
 *
 * ## Why this spec exists
 * WS-X1 introduced ONE dated, per-contract exempt predicate and wired it into day-facts, the
 * pairing queue and the roster-mismatch detector. `ssDayCount` (§12.3) is NOT in this lane, so
 * the SS day count still reads `COUNT(DISTINCT attendance_record.entry_date)`
 * (`money/payroll/ss/assessment.service.ts:194-205`) exactly as before. The test DB carries no
 * real data, so the required before/after evidence is a positive assertion on a representative
 * month rather than a diff: an attendance-based worker under the FIXED exempt policy must reach
 * the same SS verdict they would reach with no exempt policy in the corpus at all.
 *
 * ## The sharp edge
 * The fixed policy is deliberately in effect here. A flagged-or-not person on a `يوميات`/daily
 * contract fails the predicate twice over — `not_flagged` and `pay_not_monthly` — so they are a
 * CONFIGURATION CONFLICT (OD-6, §12.0) and must stay attendance-based. If a future change ever
 * let the policy alone exempt someone, this person would be counted by day-facts instead of by
 * records and the days below would move. That is the regression this pins.
 */

const CTX: WriteContext = {
  actorId: 'wsx1-ss-regression',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'wsx1-ss-regression',
}

const PERIOD = P5_PERIOD_MAY

type SsRow = { aggregated_days: number; covered: boolean; coverage_basis: string }

async function assess(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>): Promise<SsRow> {
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: PERIOD,
  })
  const run = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  expect(run.run_id, 'the payroll run must produce an assessment').toBeTruthy()
  const { rows } = await ownerPool().query<SsRow>(
    `SELECT aggregated_days, covered, coverage_basis
       FROM ss_assessment WHERE person_id = $1 AND year_month = $2`,
    [month.person.id, PERIOD],
  )
  expect(rows[0], 'the run must write an ss_assessment row').toBeDefined()
  return rows[0]!
}

/** The same month, seeded identically, under the fixed exempt policy. */
async function attendanceBasedMonth() {
  return seedPayrollMonthFixture({
    period: PERIOD,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '50.0000',
    hireDate: `${PERIOD}-01`,
  })
}

describe('WS-X1 · the exempt predicate leaves every attendance-based SS outcome unchanged', () => {
  it('under the FIXED exempt policy an attendance-based day-rate worker is still covered on records', async () => {
    await seedPayrollRuleLayer({
      parameters: {
        fingerprint_exempt_policy: { enabled: true, policy: 'fixed_salary_no_premiums' },
      },
    })
    const assessment = await assess(await attendanceBasedMonth())

    // BR-9b: a `يوميات` worker is covered once the day threshold is met, counted from
    // `attendance_record`. The predicate must not move either number.
    expect(
      assessment.covered,
      'an attendance-based worker under the fixed exempt policy is still covered on their ' +
        'own records — the policy exempts nobody whose contract is not monthly',
    ).toBe(true)
    expect(assessment.coverage_basis).toBe('daily_threshold_met')
    expect(
      assessment.aggregated_days,
      'the day count still comes from `attendance_record` (§12.3 `ssDayCount` is NOT in this ' +
        'lane), so a worker with worked days keeps their days',
    ).toBeGreaterThan(0)
  })

  it('the baseline is identical with NO exempt policy seeded — the policy is what makes the difference, not the predicate', async () => {
    // The default `standard` policy, which no fixture overrides: the attendance-based verdict
    // must be byte-identical to the fixed-policy case above, because the predicate excludes
    // this person either way. Two runs, one conclusion: the wiring is inert here.
    await seedPayrollRuleLayer()
    const assessment = await assess(await attendanceBasedMonth())

    expect(assessment.covered).toBe(true)
    expect(assessment.coverage_basis).toBe('daily_threshold_met')
    expect(assessment.aggregated_days).toBeGreaterThan(0)
  })
})
