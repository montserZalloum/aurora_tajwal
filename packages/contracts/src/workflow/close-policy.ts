import { z } from 'zod'
import { dateString, id } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { blockingItemsSchema } from '../payroll/periods.js'

/**
 * Close policy — owner and timing are configured, never hard-coded (spec §1.3,
 * FR-WFL-5, PD-455). `close_policy` (0605) column for column, plus the department read
 * and the segregated update P-1/P-11 post to.
 *
 * `closeBlockersResponseSchema` is `payroll/periods.ts`'s `blockingItemsSchema` under
 * this module's own name, not a new shape: PD-458 — `workflow.closeBlockers()` IS
 * phase 5's `collectBlockers()`, and spec §4's `CloseBlocked` IS `BlockingItems`. One
 * code, one shape, per refusal (CONVENTIONS §4).
 */

/** `close_policy` (0605), column for column. */
export const closePolicyRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  /** NULL = the legal entity's default (spec §1.3). */
  department_id: id.nullable(),
  proposer_role_id: id,
  approver_role_id: id,
  /** NULL falls back to `payroll_setting.close_target_day` (0500) — a service-layer
   *  read, not a schema default (0605's own comment). */
  target_day_of_month: z.int().min(1).max(28).nullable(),
  alert_days_before: z.int().nonnegative(),
  /** Reserved; ships `false` (spec §2.6 — SLA hours are calendar hours, not working
   *  ones). */
  working_hours_only: z.boolean(),
  valid_from: dateString,
  valid_to: dateString.nullable(),
})
export type ClosePolicyRow = z.infer<typeof closePolicyRowSchema>

/** `GET /close-policies?department_id=` — a list read carries its `total_row_count` (INV-9). */
export const closePoliciesResponseSchema = z.strictObject({
  rows: z.array(closePolicyRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type ClosePoliciesResponse = z.infer<typeof closePoliciesResponseSchema>

/** `GET /close-policies?department_id=` (spec §4). */
export const closePoliciesQuerySchema = z.strictObject({
  department_id: id.optional(),
  ...pageQuerySchema.shape,
})
export type ClosePoliciesQuery = z.infer<typeof closePoliciesQuerySchema>

/**
 * `PUT /close-policies/{id}` (spec §4, sensitive). `proposer_role_id ≠ approver_role_id`
 * mirrors `close_policy_proposer_ne_approver` (0605) at the edge, so the mistake lands
 * as a per-field 422 rather than a bare 23514 — the same reasoning `updateStationSchema`
 * applies to `allows_dual`/`rotating` (PD-455).
 */
export const updateClosePolicySchema = z
  .strictObject({
    proposer_role_id: id,
    approver_role_id: id,
    target_day_of_month: z.int().min(1).max(28).nullable(),
    alert_days_before: z.int().nonnegative(),
  })
  .superRefine((policy, ctx) => {
    if (policy.proposer_role_id === policy.approver_role_id) {
      ctx.addIssue({
        code: 'custom',
        message: 'the proposer and the approver must be different roles (close_policy_proposer_ne_approver)',
        path: ['approver_role_id'],
      })
    }
  })
export type UpdateClosePolicyInput = z.infer<typeof updateClosePolicySchema>

/** `GET /payroll/periods/{id}/close-blockers` (spec §2.6, §4). Reused unchanged from
 *  phase 5 (PD-458) — see the file header. */
export const closeBlockersResponseSchema = blockingItemsSchema
export type CloseBlockersResponse = z.infer<typeof closeBlockersResponseSchema>
