import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * General-allowance proration (DD-14, `unconfirmed`): the allowance scales by
 * worked days over pattern days. Not evidenced in the corpus; the case test that
 * pins the corpus cell is xfail until the payroll accountant confirms.
 */
export const allowanceProrationParameters = z.strictObject({
  enabled: templateEnabled,
  denominator: z.enum(['pattern_days']).default('pattern_days'),
  numerator: z.enum(['worked_days']).default('worked_days'),
})
export type AllowanceProrationParameters = z.infer<typeof allowanceProrationParameters>
