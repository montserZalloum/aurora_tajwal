import { Dec } from '@tajwal/contracts'
import type { PayModelEvaluationInput, PayModelPricer } from '../../index.js'
import { line, parseParameters, scale20, stated4 } from './common.js'

/**
 * `pay_model.flat_cycle` (spec §2.3, BR-20).
 *
 *   exact = (basic + authorised_ot + unauthorised_ot + rest_day + holiday) × rate ÷ standard_day_hours
 *
 * The rate is the PERSONAL rate on `pay_cycle_participation.personal_daily_rate` (the
 * shutdown's J3 memo), never an occupational contract rate. A cycle row without its rate
 * is J3's «missing source document»: the pricer throws a local error naming the contract
 * rather than paying zero for want of a paper trail.
 *
 * PD-437 (P5-FIX-23): a `flat_cycle` prices EVERY worked second at the plain rate. BR-20's
 * «no premiums» means no MULTIPLIER, never unpaid hours (`requirements.md:216` «Shutdown:
 * hours × daily-rate ÷ 12, no premiums at all»); `premiums.ts` still skips the model, so
 * no `overtime`/`rest_day_work`/`holiday_work` LINE is granted. The overtime hours are a
 * reported figure on the trace (BR-20's «how many overtime hours they pay at plain rate»).
 *
 * The five fields sum to `actualSeconds` (INV-1), so the gate's authorised/unauthorised
 * split does not change the total: both buckets are worked seconds and both are priced.
 * PD-407's fold has already zeroed any rest/holiday seconds it moved into `basicSeconds`,
 * so the fold's hours are counted ONCE here.
 */
export function createFlatCyclePricer(): PayModelPricer {
  return {
    code: 'flat_cycle',
    price(input: PayModelEvaluationInput) {
      const parameters = parseParameters<{ standard_day_hours: number }>(
        'flat_cycle',
        input.parameters,
      )
      if (input.personalDailyRate === null) {
        throw new Error(
          `pay_model.flat_cycle: contract ${input.employmentContractId} has no personal ` +
            'daily rate on its cycle participation — a shutdown row without its rate memo ' +
            'is a missing source document (J3, BR-20), not a zero',
        )
      }
      const rate = new Dec(input.personalDailyRate)
      const standardDay = new Dec(parameters.standard_day_hours)
      // Every worked second: basic + overtime (authorised + unauthorised) + rest + holiday.
      const workedSeconds =
        input.basicSeconds +
        input.authorisedOvertimeSeconds +
        input.unauthorisedOvertimeSeconds +
        input.restDaySeconds +
        input.holidaySeconds
      // PD-380: ONE final division — the seconds-to-hours ratio folds into the denominator.
      const exact = new Dec(workedSeconds).mul(rate).div(new Dec(3600).mul(standardDay))
      // PD-355 / FIX-05: the per-HOUR rate — the day rate over the standard day.
      const perHour = rate.div(standardDay)
      const overtimeStep =
        input.overtimeSeconds > 0
          ? [
              {
                kind: 'input' as const,
                label: 'overtime_hours_plain',
                value: stated4(new Dec(input.overtimeSeconds).div(3600)),
                from:
                  'BR-20: flat_cycle prices every worked second at the plain rate — the ' +
                  'overtime hours are reported, not premium-priced',
              },
            ]
          : []

      const basic = line({
        lineType: 'basic',
        hourClass: 'basic',
        quantitySeconds: workedSeconds,
        unitRate: scale20(perHour),
        exactAmount: exact.toString(),
        ruleId: input.ruleId,
      })
      return [overtimeStep.length > 0 ? { ...basic, trace: overtimeStep } : basic]
    },
  }
}
