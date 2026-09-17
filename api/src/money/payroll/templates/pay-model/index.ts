import type { PayModelCode } from '@tajwal/contracts'
import type { PayModelPricer } from '../../index.js'
import { createAllOrProratePricer } from './all-or-prorate.js'
import { createDailyWagePricer } from './daily-wage.js'
import { createFlatCyclePricer } from './flat-cycle.js'
import { createLumpSumPricer } from './lump-sum.js'
import { createMonthlyPricer } from './monthly.js'
import { createShiftsPricer } from './shifts.js'

/** The six pricers of spec §2.3, keyed by the `pay_model` code. */
const PRICERS: Record<PayModelCode, () => PayModelPricer> = {
  monthly: createMonthlyPricer,
  shifts: createShiftsPricer,
  daily_wage: createDailyWagePricer,
  lump_sum: createLumpSumPricer,
  all_or_prorate: createAllOrProratePricer,
  flat_cycle: createFlatCyclePricer,
}

/** One pay model's pricer, resolved by code. An unknown code is a caller bug. */
export function payModelPricerFor(code: PayModelCode): PayModelPricer {
  const create = PRICERS[code]
  if (!create) throw new Error(`pay_model: no pricer for template code ${JSON.stringify(code)}`)
  return create()
}

export { dailyWageBasicHourly } from './daily-wage.js'
export { declaredParameterKeys, parseParameters } from './common.js'
