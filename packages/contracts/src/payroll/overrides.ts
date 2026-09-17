import { z } from 'zod'
import { id, moneyString, periodString } from '../common.js'
import { accountingPeriodStatus } from './enums.js'
import { netPayableString } from './rows.js'

/**
 * `/overrides` (spec §4, §2.18; third meeting §5.2, BR-16).
 *
 * `propose(subject, applied_value, reason_code)` returns the computed `money_effect`
 * BEFORE approval: the line's delta, the slip's net delta and the settlement's
 * `net_payable` delta. `apply` is blocked with 409 `PeriodClosed` after the month
 * closed — after close the path is فروقات, never an edit.
 */

/** What the override is about: `{payslip_line}` | `{ss_assessment}` | `{rest_slot}` … */
export const overrideSubjectSchema = z.record(z.string(), z.unknown())
export type OverrideSubject = z.infer<typeof overrideSubjectSchema>

/** `GET /overrides/preview?subject=&applied_value=`. */
export const overridePreviewQuerySchema = z.strictObject({
  subject: z.string().min(1),
  applied_value: z.string(),
})
export type OverridePreviewQuery = z.infer<typeof overridePreviewQuerySchema>

/** The money the proposal would move, computed before approval (spec §2.18). */
export const overrideMoneyEffectSchema = z.strictObject({
  line_delta: moneyString,
  slip_net_delta: moneyString,
  settlement_net_payable_delta: netPayableString,
})
export type OverrideMoneyEffect = z.infer<typeof overrideMoneyEffectSchema>

export const overridePreviewResponseSchema = z.strictObject({
  subject: overrideSubjectSchema,
  applied_value: z.string(),
  money_effect: overrideMoneyEffectSchema,
})
export type OverridePreviewResponse = z.infer<typeof overridePreviewResponseSchema>

/** `POST /overrides` — the proposal body. */
export const proposeOverrideSchema = z.strictObject({
  subject: overrideSubjectSchema,
  applied_value: z.string(),
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type ProposeOverrideInput = z.infer<typeof proposeOverrideSchema>

/** 409 `PeriodClosed` detail: the override reached a month that is closed (spec §2.18). */
export const periodClosedSchema = z.strictObject({
  period_id: id,
  year_month: periodString,
  status: accountingPeriodStatus,
})
export type PeriodClosed = z.infer<typeof periodClosedSchema>
