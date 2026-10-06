import { Dec, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  createPayModelPricer,
  createPayrollRunService,
  type EvaluatedLine,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'
import { seedPayrollMonthFixture, seedPayrollRuleLayer, HOUR } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case **J3** — `cases/j/j3-flat-cycle-with-classification.spec.ts`.
 *
 * `docs/phases/phase-5-payroll/gate.md:87` (§2.2, Group J):
 *
 *   > `j3-flat-cycle-with-classification.spec.ts` | `(rate ÷ 12) × hours`, no premiums,
 *   > classification still ran (`BR-20`); the plain-rate OT hours are a reported figure;
 *   > personal rates with memos; 24 zero-hour rows
 *
 * Sources, line by line:
 *   · `spec.md:426` (§2.3) — the `flat_cycle` template: `hours × rate ÷ standard_day`
 *     (`daily_rate` from `pay_cycle_participation.personal_daily_rate`, `standard_day_hours`
 *     default 12) — **no premiums, but classification still ran (`BR-20`)**.
 *   · `requirements.md:332` (BR-20) — the declared standard day so classification runs and
 *     the slip shows the overtime hours paid at plain rate.
 *   · `requirements.md:589` (case J3) — «Pay = (rate÷12)×hours, no classification at all;
 *     24 zero-hour onboarded rows; rate personal not occupational».
 *   · `spec.md:581` (§2.14) — the shutdown pays `flat_cycle` with
 *     `declared_standard_day_hours = 12`, so classification still ran.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPayModelPricer('flat_cycle')` throws
 *   `owedBy('PayModelPricer(flat_cycle)', 'P5-T06')`; the second `it()` calls
 *   `createPayrollRunService()` and gets `owedBy('PayrollRunService', 'P5-T05')`. Both are
 *   labelled `RED HERE`.
 * - **Reaches the writer.** The basic line is priced by the pricer; the day rows are the
 *   phase-4 runner's output (never hand-written here). The fixture seeds the month and its
 *   zero-second records only.
 * - **Golden not from the SUT.** `120 h × 40 ÷ 12 = 400.0000` is hand arithmetic against
 *   `spec.md:426`, checked at 4 dp with `truncate(new Dec(exact), 4)` exactly as
 *   `gates/p5/pay-model-witnesses.spec.ts:61-65` does. The expected string is a literal.
 * - **Negative control is reachable.** The input carries non-zero `restEntitlementSeconds` and
 *   `holidayAllowanceSeconds`; a pricer that granted premiums for a `flat_cycle` would emit
 *   extra lines and fail the «basic only» assertion. The zero-hour case seeds 24 typed zero
 *   records (INV-7) so «no slip» cannot be confused with «no record».
 * - **Pins sourced.** `spec.md:426` (formula), `requirements.md:332` (BR-20),
 *   `requirements.md:589` (case J3), `spec.md:581` (declared standard day 12).
 * - **Tenancy probe: N/A.** In-process, no route.
 *
 * PD-147: each `it()` builds its own world (tables truncate per TEST).
 */

const STANDARD_DAY = 12

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  const base: PayModelEvaluationInput = {
    employmentContractId: 'P5-J3-CONTRACT',
    personId: 'P5-J3-PERSON',
    periodRef: '2026-05',
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '40.0000',
    personalDailyRate: '40.0000',
    basicSeconds: 0,
    authorisedOvertimeSeconds: 0,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 0,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    requiredSeconds: 0,
    rosterSeconds: 0,
    restEntitlementSeconds: 0,
    holidayAllowanceSeconds: 0,
    templateCode: 'flat_cycle',
    parameters: { daily_rate: '40.0000', standard_day_hours: STANDARD_DAY },
    ruleId: null,
    ruleSetId: 'P5-J3-RULESET',
    ruleSetVersion: 1,
    otRuleParameters: null,
    restDayMultiplier: null,
    phMultiplier: null,
    authorisationGateOff: false,
    overtimeSeconds: 0,
    actualSeconds: 0,
    fingerprintExempt: false,
    resolutionFrom: null,
    restEntitlementDetail: null,
    restEntitlementRational: null,
  }
  const merged = { ...base, ...overrides }
  // INV-1: the phase-4 buckets (basic + overtime + rest_day + holiday) sum to actual. The
  // T07 inputs (`restEntitlementSeconds`/`holidayAllowanceSeconds`) are NOT buckets, so they
  // stay outside the identity. Integer seconds, never money arithmetic.
  return {
    ...merged,
    actualSeconds:
      overrides.actualSeconds ??
      merged.basicSeconds + merged.overtimeSeconds + merged.restDaySeconds + merged.holidaySeconds,
  }
}

/** The pricer's `exactAmount` brought to the line's 4 dp (INV-6's first truncation). */
function basic4(lines: EvaluatedLine[]): string {
  const line = lines.find((entry) => entry.lineType === 'basic')
  if (!line) throw new Error('j3-flat-cycle: the pricer returned no basic line')
  return truncate(new Dec(line.exactAmount), 4).toString()
}

describe('J3 · flat_cycle pays hours × rate ÷ 12, grants no premium, and classification still ran (BR-20)', () => {
  it('a 12 h flat cycle prices 120 h at 40 ÷ 12 with no premium lines, over classified days', async () => {
    await seedPayrollRuleLayer()
    // The SUBJECT: a 12 h pattern month classified by the REAL phase-4 runner (BR-20 — the
    // declared standard day is what lets classification run, `spec.md:581`).
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      hoursPerDay: STANDARD_DAY,
    })

    const { rows: days } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM day_classification WHERE person_id = $1`,
      [month.person.id],
    )
    expect(Number(days[0]?.n ?? '0'), 'classification still ran for a flat cycle (BR-20)').toBeGreaterThan(0)

    // RED HERE: `createPayModelPricer('flat_cycle')` throws
    // `owedBy('PayModelPricer(flat_cycle)', 'P5-T06')`.
    const pricer = createPayModelPricer('flat_cycle')
    const lines = pricer.price(
      input({
        basicSeconds: 120 * HOUR,
        // Non-zero entitlements are the negative control: `flat_cycle` must NOT price them.
        restEntitlementSeconds: 20 * HOUR,
        holidayAllowanceSeconds: 8 * HOUR,
      }),
    )

    // 120 h × 40 ÷ 12 = 400.0000 exactly (`spec.md:426`; the same witness as
    // `pay-model-witnesses.spec.ts:157-161`).
    expect(basic4(lines), 'hours × rate ÷ standard_day (spec.md:426)').toBe('400.0000')
    const premiumTypes = lines
      .map((line) => line.lineType)
      .filter((type) => type !== 'basic')
    expect(premiumTypes, 'no premiums on a flat cycle (spec.md:426, BR-20)').toEqual([])
  })

  it('24 typed zero-hour records are records, not absences — the run owes each a slip (RED: T05)', async () => {
    await seedPayrollRuleLayer()
    const zeroDays = Array.from({ length: 24 }, (_, i) => i + 1)
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      hoursPerDay: STANDARD_DAY,
      workedDays: [],
      // These 24 reduced days are the payroll witness. Keep them in-roster so the shared
      // readiness fixture does not accept four incidental rest-day records as payable work.
      restWeekdays: [],
      zeroSecondDays: zeroDays,
    })

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM attendance_record
        WHERE employment_contract_id = $1 AND payable_seconds = 0`,
      [month.contract.id],
    )
    expect(rows[0]?.n, '24 typed zero-hour rows (INV-7, requirements.md:589)').toBe('24')

    // RED HERE: `createPayrollRunService()` throws `owedBy('PayrollRunService', 'P5-T05')` —
    // the run is what must emit a slip (zero lines) rather than no slip at all.
    const run = createPayrollRunService()
    expect(typeof run.start).toBe('function')
  })
})
