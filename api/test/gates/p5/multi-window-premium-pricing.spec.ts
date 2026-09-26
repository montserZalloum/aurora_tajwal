import { describe, expect, it } from 'vitest'
import { HOUR, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  createPayrollEvaluator,
  type PayModelEvaluationInput,
  type PayslipLine,
  type PremiumWindowInput,
} from '../../../src/money/payroll/index.js'

/**
 * PD-562 (26 Sep 2026, RE-010) — the payroll half. Owner ruling: a date-attributable
 * quantity (OT/rest/PH premiums) is governed by the rule set effective ON THAT DATE, not
 * by the run's single decision-date snapshot applied uniformly to the whole period.
 *
 * `evaluator.ts`'s `priceMultiWindowPremiums` is the mechanism: when a contract-period's
 * days resolved MORE THAN ONE rule set (`day_classification.rule_set_id`, itself per-date
 * since the classification fix), `PayModelEvaluationInput.premiumWindows` carries one entry
 * per rule-set window with that window's OWN day-level seconds and its OWN
 * `ot_rule`/`rest_day_multiplier`/`ph_multiplier`. This file falsifies the OLD ("whole
 * period at the decision-date rate") behaviour with a real two-window fixture split at a
 * mid-month boundary — an activation on the 16th of a 31-day month — and pins the NEW one.
 *
 * Fixture: a `monthly` contract, salary 2480.0000, `denominator_hours_per_day` 8, 31
 * calendar days ⇒ `basic_hourly` = 2480 ÷ (8 × 31) = 10.0000 exactly (chosen so every
 * amount below is exact, no rounding hair).
 *   Window A (days 1–15, RS-EARLY v1): `ot_rule.multiplier` 1.2500, `rest_day_multiplier`
 *     1.2500. 10 h authorised OT, 4 h rest.
 *   Window B (days 16–31, RS-LATE v2): `ot_rule.multiplier` 1.5000, NO `rest_day_multiplier`
 *     rule (PD-407 folds its rest hours to basic). 6 h authorised OT, 3 h rest.
 *
 * The OLD, falsified expectation (uniform at RS-LATE's rate): overtime priced ALL 16 h at
 * 1.5000 (240.0000) and rest ALL 7 h at whatever RS-LATE resolves (here: folded to basic,
 * so 70.0000 as basic, not a premium at all) — a single €-figure with no window boundary.
 * The correct, NEW expectation below prices window A's hours at 1.2500/1.2500 and window
 * B's at 1.5000/folded-to-basic, as two separate `overtime` lines and one `rest_day_work`
 * line, each carrying its OWN `ruleSetId`.
 */

const SALARY = '2480.0000'
// basic_hourly = 2480 / (8 × 31) = 10.0000, folded into the formulas below directly.

const OT_A = {
  enabled: true,
  basic_denominator: '1.0000',
  premium_denominator: '1.0000',
  basic_hourly: '1.0000',
  premium_flat_hourly: '1.2500',
  ot_base_includes_allowances: false,
  variant: 'multiplier',
  multiplier: '1.2500',
  base_override: null,
}

const OT_B = { ...OT_A, multiplier: '1.5000', premium_flat_hourly: '1.5000' }

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'P5-MWP-CONTRACT',
    personId: 'P5-MWP-PERSON',
    periodRef: P5_PERIOD_MAY,
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: SALARY,
    personalDailyRate: null,
    basicSeconds: 200 * HOUR,
    authorisedOvertimeSeconds: 16 * HOUR,
    unauthorisedOvertimeSeconds: 0,
    restDaySeconds: 7 * HOUR,
    holidaySeconds: 0,
    phAllowanceSeconds: 0,
    requiredSeconds: 248 * HOUR,
    rosterSeconds: 248 * HOUR,
    restEntitlementSeconds: 0,
    holidayAllowanceSeconds: 0,
    restEntitlementRational: null,
    templateCode: 'monthly',
    parameters: { salary: SALARY, denominator_hours_per_day: 8 },
    ruleId: null,
    ruleSetId: 'RS-LATE',
    ruleSetVersion: 2,
    otRuleParameters: OT_B,
    restDayMultiplier: null,
    phMultiplier: null,
    authorisationGateOff: true,
    overtimeSeconds: 16 * HOUR,
    actualSeconds: 223 * HOUR, // 200 + 16 + 7 + 0 (INV-1)
    fingerprintExempt: false,
    resolutionFrom: null,
    restEntitlementDetail: null,
    ...overrides,
  }
}

const WINDOW_A: PremiumWindowInput = {
  ruleSetId: 'RS-EARLY',
  ruleSetVersion: 1,
  authorisedOvertimeSeconds: 10 * HOUR,
  unauthorisedOvertimeSeconds: 0,
  overtimeSeconds: 10 * HOUR,
  restDaySeconds: 4 * HOUR,
  holidaySeconds: 0,
  otRuleParameters: OT_A,
  restDayMultiplier: '1.2500',
  phMultiplier: null,
}

const WINDOW_B: PremiumWindowInput = {
  ruleSetId: 'RS-LATE',
  ruleSetVersion: 2,
  authorisedOvertimeSeconds: 6 * HOUR,
  unauthorisedOvertimeSeconds: 0,
  overtimeSeconds: 6 * HOUR,
  restDaySeconds: 3 * HOUR,
  holidaySeconds: 0,
  otRuleParameters: OT_B,
  restDayMultiplier: null, // PD-407: no rule for this window ⇒ folds to basic
  phMultiplier: null,
}

const CTX = { actorId: 'p5-mwp', actorRole: 'system', realm: 'staff' as const, requestId: 'p5-mwp' }

function overtimeLines(lines: readonly PayslipLine[]): PayslipLine[] {
  return lines.filter((l) => l.lineType === 'overtime' && l.hourClass === 'overtime')
}
function restLines(lines: readonly PayslipLine[]): PayslipLine[] {
  return lines.filter((l) => l.lineType === 'rest_day_work')
}
function basicLine(lines: readonly PayslipLine[]): PayslipLine | undefined {
  return lines.find((l) => l.lineType === 'basic')
}

describe('PD-562 · a mid-month rule-set boundary prices each window’s premiums at ITS OWN rate', () => {
  it('two overtime lines, one per window, each at that window’s own multiplier and rule_set_id — never one uniform 16 h line', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(
      input({ premiumWindows: [WINDOW_A, WINDOW_B] }),
      CTX,
    )

    const ot = overtimeLines(lines)
    expect(ot, 'the OLD behaviour priced ALL 16 h as one line at the decision-date rate').toHaveLength(2)

    const early = ot.find((l) => l.ruleSetId === 'RS-EARLY')
    const late = ot.find((l) => l.ruleSetId === 'RS-LATE')
    expect(early, 'window A’s own overtime line').toBeDefined()
    expect(late, 'window B’s own overtime line').toBeDefined()

    // 10 h × 10.0000 × 1.2500 = 125.0000 — NOT 10 h × 1.5000 (150.0000, the late rate).
    expect(early?.quantitySeconds).toBe(10 * HOUR)
    expect(early?.amount).toBe('125.0000')
    expect(early?.ruleSetVersion).toBe(1)

    // 6 h × 10.0000 × 1.5000 = 90.0000.
    expect(late?.quantitySeconds).toBe(6 * HOUR)
    expect(late?.amount).toBe('90.0000')
    expect(late?.ruleSetVersion).toBe(2)

    // The falsified OLD figure (uniform at 1.5000 for all 16 h) would have been 240.0000 —
    // confirm the sum is the WINDOWED total, not that.
    const totalOt = ot.reduce((sum, l) => sum + Number(l.amount), 0)
    expect(totalOt).toBeCloseTo(215, 4) // 125.0000 + 90.0000, not 240.0000
  })

  it('rest-day work: window A prices its 4 h at 1.2500; window B has no rule, so its 3 h fold to basic (PD-407, per window)', async () => {
    const { lines, trace } = await createPayrollEvaluator().evaluate(
      input({ premiumWindows: [WINDOW_A, WINDOW_B] }),
      CTX,
    )

    const rest = restLines(lines)
    expect(rest, 'only window A resolved a rest_day_multiplier — one line, not a folded whole-period one').toHaveLength(1)
    expect(rest[0]?.ruleSetId).toBe('RS-EARLY')
    // 4 h × 10.0000 × 1.2500 = 50.0000.
    expect(rest[0]?.quantitySeconds).toBe(4 * HOUR)
    expect(rest[0]?.amount).toBe('50.0000')

    // basic = 200 h + window B's 3 h (folded) = 203 h ⇒ 2480 ÷ 248 × 203 = 2030.0000.
    expect(basicLine(lines)?.quantitySeconds).toBe(203 * HOUR)
    expect(basicLine(lines)?.amount).toBe('2030.0000')
    expect(
      trace.some((step) => step.label === 'premium_window_unpriced_as_basic'),
      'the trace records the per-window fold',
    ).toBe(true)
  })

  it('the single-window path (no premiumWindows) is unchanged: one uniform overtime line at the decision-date rate', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(input({}), CTX)
    const ot = overtimeLines(lines)
    expect(ot).toHaveLength(1)
    // 16 h × 10.0000 × 1.5000 = 240.0000 — the flat fields, uniform, exactly as before PD-562.
    expect(ot[0]?.amount).toBe('240.0000')
    // `templates/pay-model/common.ts`'s `line()` sets `ruleSetId: null` for a line that
    // names no window (never `undefined`) — `run/compute.ts`'s `line.ruleSetId ??
    // input.ruleSnapshotId` treats both the same, falling back to the decision-date snapshot.
    expect(ot[0]?.ruleSetId, 'no window ⇒ falls back to the run’s decision-date snapshot').toBeNull()
  })
})
