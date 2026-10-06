import { Hours, type Buckets, type ClassificationSourceParameters, type DayInput } from '@tajwal/contracts'

/** The R-18 source shape; keep it local so the registry does not create a barrel cycle. */
type CheckoutThresholdSource = {
  readonly key: 'checkout_threshold'
  firstPass(input: DayInput, params: ClassificationSourceParameters): Buckets
}

export class CheckoutThresholdRegularHoursRequiredError extends Error {
  constructor() {
    super('checkout_threshold requires regular_hours')
    this.name = 'CheckoutThresholdRegularHoursRequiredError'
  }
}

/**
 * `checkout_threshold` uses the payable hours printed by the signed sheet. The bands are
 * deliberately not consulted here: R-18 makes them a cross-check, while `regular_hours`
 * is the quantity that reproduces the paper. This remains a pure, integer-seconds pass;
 * the supplied payable seconds are exact by default and may reflect an explicit upstream
 * rounding policy (PD-697; phase-7 spec §2.4).
 */
export const checkoutThresholdSource: CheckoutThresholdSource = {
  key: 'checkout_threshold',
  firstPass(input, params) {
    const actual = input.actualSeconds
    if (params.regular_hours === null) {
      throw new CheckoutThresholdRegularHoursRequiredError()
    }

    if (params.weekday_as_holiday.includes(input.weekday)) {
      return buckets({ holiday: actual })
    }

    const regularSeconds = Hours.fromDecimalHours(params.regular_hours).seconds
    const basic = Math.min(actual, regularSeconds)
    return buckets({ basic, overtime: actual - basic })
  },
}

function buckets(overrides: Partial<Buckets>): Buckets {
  return { basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0, ...overrides }
}
