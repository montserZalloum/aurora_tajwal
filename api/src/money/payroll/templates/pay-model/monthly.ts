import { Dec, type DecimalValue } from '@tajwal/contracts'
import type { EvaluatedLine, PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import {
  entitledRational,
  holidayAllowanceSeconds,
  line,
  money,
  parseParameters,
  scale20,
} from './common.js'

/**
 * `pay_model.monthly` (spec §2.3, PRD §4.5, PD-359, PD-364).
 *
 *   exact = salary × (basic + rest_entitlement + holiday_allowance hours)
 *           ÷ (nominal_day_hours × calendar_days)
 *
 * ONE division, at full precision — the phase-0 evaluator's single-division form. The
 * reason it matters: `600 × 248 h ÷ 248 h` terminates at 600.0000 exactly (BR-7), where
 * a truncated `salary ÷ 248` intermediate returns 599.9999 on every full month forever.
 *
 * PD-364: ONE `basic` line carries the displayed-basic identity; the rest and holiday
 * hours are `exact_amount 0` hour-class lines (their money is INSIDE basic), recorded so
 * the slip shows the composition PRD §5.5.1 names.
 *
 * PD-359: the cohort form passes the rule's `salary` parameter THROUGH `payRate`, so the
 * pricer reads one source and the real contract run (`pay_rate_kind = monthly`) reads the
 * same field.
 */
export function createMonthlyPricer(): PayModelPricer {
  return {
    code: 'monthly',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<{ denominator_hours_per_day: number }>(
        'monthly',
        input.parameters,
      )
      const salary = money(input)
      const denominatorHours = new Dec(parameters.denominator_hours_per_day).mul(input.calendarDays)
      if (denominatorHours.isZero()) {
        throw new RangeError(
          `pay_model.monthly: denominator_hours_per_day × calendar_days is zero for contract ` +
            `${input.employmentContractId}`,
        )
      }
      // PD-380 / BR-7: ONE division. With the entitlement as gap × worked ÷ available (in
      // seconds), the amount is
      //   salary × ((basic + holiday) × available + gap × worked) ÷ (nominal × days × 3600 × available)
      // — every operand an integer or the salary, so 600 × 248 h ÷ 248 h terminates at
      // 600.0000 and 520 × (200 + 40 × 25/26) ÷ 248 terminates at 500.0000, where a
      // pre-divided decimal entitlement (low by 1e-38) would have cut to 499.9999.
      const rest = entitledRational(input)
      const basicPlusHoliday = new Dec(input.basicSeconds).add(holidayAllowanceSeconds(input))
      const denominatorSeconds = denominatorHours.mul(3600)
      const exact = salary
        .mul(basicPlusHoliday.mul(rest.denominator).add(rest.numerator))
        .div(denominatorSeconds.mul(rest.denominator))
      // PD-355 / FIX-05: `unit_rate` is the PER-HOUR rate (600 ÷ 248), never per second.
      const hourly = salary.div(denominatorHours)

      return [
        line({
          lineType: 'basic',
          hourClass: 'basic',
          quantitySeconds: input.basicSeconds,
          unitRate: scale20(hourly),
          exactAmount: exact.toString(),
          ruleId: input.ruleId,
        }),
        line({
          lineType: 'rest_entitlement',
          hourClass: 'rest_entitlement',
          quantitySeconds: input.restEntitlementSeconds,
          unitRate: scale20(hourly),
          exactAmount: '0',
          ruleId: input.ruleId,
        }),
        ...holidayAllowanceLines(input, hourly),
      ]
    },
  }
}

/**
 * PD-562 follow-up (26 Sep 2026) — the common case (`holidayAllowanceWindows` absent, or
 * exactly one window) is the SAME single `exactAmount: '0'` display line as always
 * (PD-364: the money is inside `basic`'s one division, never per-line here). Two or more
 * windows means one such line PER WINDOW instead, `quantitySeconds` split by window and
 * each tagged with THAT window's OWN `ruleSetId`/`ruleSetVersion` — legibility only; the
 * money is still the SAME single `basic` division, fed the SUM of every window's seconds
 * (`run/compute.ts`'s `holidayAllowanceWindowsFor`).
 */
function holidayAllowanceLines(input: PayModelEvaluationInput, hourly: DecimalValue): EvaluatedLine[] {
  const windows = input.holidayAllowanceWindows
  if (!windows || windows.length <= 1) {
    return [
      line({
        lineType: 'holiday_allowance',
        hourClass: 'holiday_allowance',
        quantitySeconds: input.holidayAllowanceSeconds,
        unitRate: scale20(hourly),
        exactAmount: '0',
        ruleId: input.ruleId,
      }),
    ]
  }
  return windows.map((window) =>
    line({
      lineType: 'holiday_allowance',
      hourClass: 'holiday_allowance',
      quantitySeconds: window.seconds,
      unitRate: scale20(hourly),
      exactAmount: '0',
      ruleId: input.ruleId,
      ruleSetId: window.ruleSetId,
      ruleSetVersion: window.ruleSetVersion,
    }),
  )
}
