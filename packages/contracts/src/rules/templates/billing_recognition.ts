import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Billing recognition when a contract is silent on Fridays and public holidays
 * (DD-8): a holiday listed in the calendar is recognised as billable by default;
 * the contract row can override it.
 *
 * PHASE 7 adds `special` (spec §2.8): the contract declares the class PH work bills
 * as (`work_class`) and whether unworked PH is billed (`bill_unworked`). Both
 * parameters are meaningful ONLY when `public_holiday = 'special'` — under
 * `recognised` / `not_recognised` they are ignored.
 */
export const billingRecognitionParameters = z.strictObject({
  enabled: templateEnabled,
  public_holiday: z.enum(['recognised', 'not_recognised', 'special']).default('recognised'),
  work_class: z.enum(['overtime_holiday', 'overtime']).nullable().default(null),
  bill_unworked: z.boolean().default(false),
})
export type BillingRecognitionParameters = z.infer<typeof billingRecognitionParameters>
