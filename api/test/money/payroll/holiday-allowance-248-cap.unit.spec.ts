import { Money, truncate } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { toPayslipLine } from '../../../src/money/payroll/templates/line-builder.js'
import {
  createPayrollEvaluator,
  type EvaluatedLine,
  type PayModelEvaluationInput,
} from '../../../src/money/payroll/index.js'

/**
 * PRD §5.5.3's worked example, pinned through the layer that computes the MONEY: the monthly
 * pay model, priced by the evaluator (PRD-364's one-division basic line plus the §2.4 premium
 * lines). Not the allowance calculator — this spec is about what reaches the payslip.
 *
 * The shape: an 8-h pattern, salary 600, a 31-day month (so the denominator is `8 × 31 = 248`),
 * full attendance, and ONE public holiday. `R` (PH-inclusive roster) = `31 × 8 = 248`; the PH
 * day carries `holiday := A` in phase 4, so basic is the 30 non-PH work days = 240 h; the
 * BR-6a gap is `MAX(0, 248 − 248) = 0`; the allowance is the PH day's own 8 h.
 *
 *   unworked PH: basic 240 + rest 0 + allowance 8 = 248 → 600 × 248/248 = **600.0000**
 *   worked   PH: basic 240 + rest 0 + allowance 8 = 248 → **600.0000** (the day's own hours
 *                are the allowance) PLUS a `holiday_work` line of 8 h × 600/248 × 1.5 =
 *                29.032258… → **29.0322** (INV-6 truncation; 29.0322, not a rounded 29.0323).
 *
 * The ruling (PRD §5.5.3; owner, 27 Sep 2026): the allowance is paid on EVERY recognised PH
 * day, INCLUDING a worked one; the worked hours stack on top at ×1.5; and the gap stays on
 * the PH-inclusive roster so the PH hours are counted once (never «248 − المطلوب» beside the
 * allowance). The negative control is the OLD behaviour: a worked PH day contributed 0, so
 * basic alone read 600 × 240/248 = 580.6452.
 */

const HOUR = 3600
const hours = (h: number): number => h * HOUR

/** 600 ÷ 248 — the monthly basic hourly the premium multiplies. */
const HOURLY = Money.of('600.0000').div('248')

function input(overrides: Partial<PayModelEvaluationInput>): PayModelEvaluationInput {
  return {
    employmentContractId: 'HA-CAP-CONTRACT',
    personId: 'HA-CAP-PERSON',
    periodRef: '2026-05',
    calendarDays: 31,
    employedDays: 31,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    personalDailyRate: null,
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
    restEntitlementRational: null,
    templateCode: 'monthly',
    parameters: { salary: '600.0000', denominator_hours_per_day: 8 },
    ruleId: null,
    ruleSetId: 'HA-CAP-RULESET',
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
    ...overrides,
  }
}

/**
 * 8-h pattern, 31 employed days, one PH (no rest days): R = 248 h PH-inclusive, المطلوب = 240 h.
 * `worked = true` puts the PH day's 8 h in the holiday bucket and resolves `ph_multiplier`.
 */
function workedExample(worked: boolean): PayModelEvaluationInput {
  return input({
    rosterSeconds: hours(248),
    requiredSeconds: hours(240),
    basicSeconds: hours(240),
    holidaySeconds: worked ? hours(8) : 0,
    holidayAllowanceSeconds: hours(8),
    actualSeconds: worked ? hours(248) : hours(240),
    phMultiplier: worked ? '1.5000' : null,
  })
}

const CTX = { actorId: 'ha-cap', actorRole: 'system', realm: 'staff' as const, requestId: 'ha-cap' }

function lineOf(lines: readonly EvaluatedLine[], lineType: string): EvaluatedLine | undefined {
  return lines.find((entry) => entry.lineType === lineType)
}

/** The stored 4-dp amount, through the product's own line builder (trunc(exactAmount, 4), INV-6). */
function amountOf(line: EvaluatedLine | undefined): string | undefined {
  return line === undefined ? undefined : toPayslipLine(line).amount
}

describe('PRD §5.5.3 · the 248 cap at full attendance around one PH day', () => {
  it('an UNWORKED PH day: basic = 600.0000 (240 work + 8 allowance of the 248 h)', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(workedExample(false), CTX)

    const basic = lineOf(lines, 'basic')
    const allowance = lineOf(lines, 'holiday_allowance')
    expect(allowance?.quantitySeconds, 'the PH day’s own 8 h').toBe(hours(8))
    expect(basic?.quantitySeconds, 'the 30 non-PH work days').toBe(hours(240))
    expect(amountOf(basic), '600 × (240 + 0 + 8) ÷ 248 = 600.0000').toBe('600.0000')
    expect(lineOf(lines, 'holiday_work'), 'no worked holiday hours').toBeUndefined()
  })

  it('a WORKED PH day: basic is STILL 600.0000 and the 8 worked hours add 29.0322 at ×1.5', async () => {
    const { lines } = await createPayrollEvaluator().evaluate(workedExample(true), CTX)

    const basic = lineOf(lines, 'basic')
    const allowance = lineOf(lines, 'holiday_allowance')
    const holidayWork = lineOf(lines, 'holiday_work')

    // The allowance is paid on the worked day too (the ruling), so the basic line is unchanged
    // and the worked hours are an ADDITIONAL premium line — paid twice by design.
    expect(allowance?.quantitySeconds, 'the worked PH day still carries its own 8 h').toBe(hours(8))
    expect(basic?.quantitySeconds).toBe(hours(240))
    expect(amountOf(basic), '600 × (240 + 0 + 8) ÷ 248 = 600.0000').toBe('600.0000')
    expect(amountOf(basic), 'the pre-ruling reading was 600 × 240/248 = 580.6452').not.toBe('580.6452')

    expect(holidayWork?.quantitySeconds, 'the 8 h worked inside the PH').toBe(hours(8))
    expect(amountOf(holidayWork), '8 × 600/248 × 1.5, trunc 4').toBe(
      truncate(HOURLY.mul('8').mul('1.5'), 4).toString(),
    )
    expect(amountOf(holidayWork)).toBe('29.0322')
  })

  it('the credited basic-line hours are exactly the nominal 248 h in both cases (BR-7)', async () => {
    for (const worked of [false, true]) {
      const { lines } = await createPayrollEvaluator().evaluate(workedExample(worked), CTX)
      const basic = lineOf(lines, 'basic')?.quantitySeconds ?? 0
      const rest = lineOf(lines, 'rest_entitlement')?.quantitySeconds ?? 0
      const allowance = lineOf(lines, 'holiday_allowance')?.quantitySeconds ?? 0
      expect(basic + rest + allowance, `worked=${worked} — MAX(R, N·C) = 248 h`).toBe(hours(248))
    }
  })
})
