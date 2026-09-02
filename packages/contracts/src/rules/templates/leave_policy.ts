import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Leave policy (DD-15): accrual runs per contract year. `annual_tiers` are the
 * statutory Jordan tiers — 14 days, rising to 21 after five years of service. The
 * completeness check requires the tiers contiguous and covering [1, max_days].
 */
export const leavePolicyParameters = z.strictObject({
  enabled: templateEnabled,
  accrual_window: z.enum(['per_contract_year']).default('per_contract_year'),
  annual_tiers: z
    .array(
      z.strictObject({
        from_year: z.int(),
        to_year: z.int().nullable(),
        days: z.int(),
      }),
    )
    .default([
      { from_year: 1, to_year: 5, days: 14 },
      { from_year: 6, to_year: null, days: 21 },
    ]),
})
export type LeavePolicyParameters = z.infer<typeof leavePolicyParameters>
