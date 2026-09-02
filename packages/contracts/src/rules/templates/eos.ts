import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * End-of-service indemnity (DD-6, `unconfirmed`): one month of the last basic wage
 * per service year. SSC-enrolled employees accrue only for their pre-enrolment
 * service, which `accrue_after_ssc_enrolment = false` encodes.
 */
export const eosParameters = z.strictObject({
  enabled: templateEnabled,
  months_per_year: z.int().default(1),
  wage_base: z.enum(['last_basic_wage']).default('last_basic_wage'),
  accrue_after_ssc_enrolment: z.boolean().default(false),
})
export type EosParameters = z.infer<typeof eosParameters>
