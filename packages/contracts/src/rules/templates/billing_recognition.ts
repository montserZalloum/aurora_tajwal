import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Billing recognition when a contract is silent on Fridays and public holidays
 * (DD-8): a holiday listed in the calendar is recognised as billable by default;
 * the contract row can override it.
 */
export const billingRecognitionParameters = z.strictObject({
  enabled: templateEnabled,
  public_holiday: z.enum(['recognised', 'not_recognised']).default('recognised'),
})
export type BillingRecognitionParameters = z.infer<typeof billingRecognitionParameters>
