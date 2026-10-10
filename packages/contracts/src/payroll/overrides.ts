import { z } from 'zod'
import { id, moneyString, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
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
  decision: z.enum(['carry_forward', 'employer_absorbs', 'documented_suspension']).optional(),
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

/**
 * `override.status` (migration 0004:85) — a closed vocabulary; a new member is a
 * typecheck error in the page, never a fallback string.
 */
export const OVERRIDE_STATUSES = ['proposed', 'approved', 'applied', 'rejected', 'void'] as const
export const overrideStatusSchema = z.enum(OVERRIDE_STATUSES)
export type OverrideStatus = z.infer<typeof overrideStatusSchema>

/**
 * One override as the line strip (P-4) reads it — `get /overrides?subject=`. The row
 * carries what the strip states (status, the proposer, the approver, the applied value
 * and the money effect PD-425 requires shown before approval) and nothing the page
 * re-derives; `applied_value` is the JSONB scalar as the service normalises it to its
 * wire string (INV-5).
 */
export const payrollOverrideRowSchema = z.strictObject({
  id,
  subject_ref: overrideSubjectSchema,
  status: overrideStatusSchema,
  proposed_by: z.string().min(1),
  approved_by: z.string().nullable(),
  proposed_by_display_name: z.string().nullable().optional(),
  approved_by_display_name: z.string().nullable().optional(),
  applied_value: z.string(),
  money_effect: moneyString.nullable(),
  /** Present on the payroll reader so a P-4 BR-9e row can name its decision. */
  reason_code_name_ar: z.string().nullable().optional(),
  /**
   * The standing-register migration this override came from (R-16, W3-9); NULL/absent on
   * an ordinary override. It is the handle the A-24 panel's second-hand approve names
   * (`POST /overrides/migrate/{migration_id}/approve`) — never the override's own id.
   */
  migration_id: id.nullable().optional(),
})
export type PayrollOverrideRow = z.infer<typeof payrollOverrideRowSchema>

/**
 * `GET /overrides?subject=&status=` — the scoped list read (PD-425). `subject` is the
 * JSON subject string the preview route already uses (`{"payslip_line":"…"}`); the
 * subject ref is the natural key, so P-4 reads a line's overrides without a join.
 */
export const overrideListQuerySchema = z.strictObject({
  subject: z.string().min(1).optional(),
  status: overrideStatusSchema.optional(),
  /**
   * `migrated=true` restricts the list to overrides a standing-register migration created
   * (`migration_id IS NOT NULL`, W3-9) — the A-24 panel's server-side filter, so the panel
   * never pages through every ordinary override to find the migrated ones itself. A URL
   * carries only strings and `zodBody` does no coercion, so the boolean coerces HERE
   * (`workflow/action.ts`'s query pattern); `z.literal(true)` 422s on the string "true".
   */
  migrated: z.preprocess(
    (value) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value),
    z.boolean().optional(),
  ),
  ...pageQuerySchema.shape,
})
export type OverrideListQuery = z.infer<typeof overrideListQuerySchema>

/**
 * The list envelope (PD-94, CONVENTIONS §4): `rows`, the FULL-set `total_row_count`,
 * and the `totals` object every phase-0 list already carries (this route IS
 * `/api/overrides`, a phase-0 list endpoint). There is no numeric aggregate, so
 * `totals` is empty by construction.
 */
export const overrideListResponseSchema = z.strictObject({
  rows: z.array(payrollOverrideRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type OverrideListResponse = z.infer<typeof overrideListResponseSchema>

/** `POST /overrides/{id}/approve` — a DIFFERENT actor from the proposer (§7.3). */
export const approveOverrideSchema = z.strictObject({
  reason: z.string().max(1000).optional(),
})
export type ApproveOverrideInput = z.infer<typeof approveOverrideSchema>

/** `POST /overrides/{id}/apply` — the only writer of `is_override` (PD-356). */
export const applyOverrideSchema = z.strictObject({
  reason: z.string().max(1000).optional(),
})
export type ApplyOverrideInput = z.infer<typeof applyOverrideSchema>

/** `POST /overrides/{id}/void` — the reason code is mandatory (`ReasonRequired`). */
export const voidOverrideSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().max(1000).nullable().optional(),
})
export type VoidOverrideInput = z.infer<typeof voidOverrideSchema>
