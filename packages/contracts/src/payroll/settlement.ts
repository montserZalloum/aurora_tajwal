import { z } from 'zod'
import { id, moneyString, periodString } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { settlementComponentListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { payslipLineRowSchema, settlementRowSchema } from './rows.js'

/**
 * `POST /settlements`, `GET /settlements/{id}`, `POST /settlements/{id}/settle` and
 * `POST /settlement-components` (spec §4, §1.7, §2.13).
 *
 * `net_payable` is `TRUNC(net, 2)` applied ONCE, here and nowhere else (BR-13,
 * PD-INV-6), so it crosses the wire as a 2-dp string — its OWN regex, not the 4-dp
 * `moneyString`. A settlement assembles a person's slips across contracts AND across a
 * free-date cycle's monthly halves.
 */

/**
 * `POST /settlements` body: `{pay_cycle_id | period, person_id}` (spec §4). Exactly one
 * of the cycle or the month names what is being assembled.
 */
export const createSettlementInputSchema = z
  .strictObject({
    pay_cycle_id: id.optional(),
    period: periodString.optional(),
    person_id: id,
  })
  .superRefine((body, ctx) => {
    if ((body.pay_cycle_id === undefined) === (body.period === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'exactly one of pay_cycle_id (a cycle) or period (a month)',
      })
    }
  })
export type CreateSettlementInput = z.infer<typeof createSettlementInputSchema>

export const settlementResponseSchema = z.strictObject({
  settlement: settlementRowSchema,
})
export type SettlementResponse = z.infer<typeof settlementResponseSchema>

/** `POST /settlements/{id}/settle` — creates the single payment instruction (spec §4). */
export const settleSettlementResponseSchema = z.strictObject({
  settlement: settlementRowSchema,
  payment_instruction_id: id,
})
export type SettleSettlementResponse = z.infer<typeof settleSettlementResponseSchema>

/**
 * `POST /settlement-components` (spec §4, §2.13, P-7): a signed amount, a target period
 * and a reason. `amount` uses `moneyString` — the SIGN is meaningful (فروقات are ±),
 * and a free-text category is not representable (`settlement_category_id` is an id).
 *
 * P5-FIX-02(b): the optional `suspense_balance_id` names the recall/ hold balance this
 * فروقات line settles. When present the component service clears it
 * (`cleared_at = now()`, `cleared_by`, `cleared_to_ref` = the new line) in the same
 * transaction as the line — the human P-7 action that closes the money the recall
 * parked (PD-379, runbook 4 §4).
 */
export const createSettlementComponentInputSchema = z.strictObject({
  payslip_id: id,
  settlement_category_id: id,
  payroll_transmitted_difference_id: id.optional(),
  amount: moneyString,
  target_period: periodString,
  reason: z.string().trim().min(3).max(1000),
  suspense_balance_id: id.optional(),
})
export type CreateSettlementComponentInput = z.infer<typeof createSettlementComponentInputSchema>

/** `PUT /settlement-components/{id}` — the mutable half of the same body. */
export const updateSettlementComponentInputSchema = z.strictObject({
  settlement_category_id: id,
  payroll_transmitted_difference_id: id.optional(),
  amount: moneyString,
  target_period: periodString,
  reason: z.string().trim().min(3).max(1000),
})
export type UpdateSettlementComponentInput = z.infer<typeof updateSettlementComponentInputSchema>

export const settlementComponentDecisionSchema = z.strictObject({ reason: z.string().trim().min(3).max(1000) })
export type SettlementComponentDecision = z.infer<typeof settlementComponentDecisionSchema>

/**
 * One فروقات line in the `GET /settlement-components?person=&period=` LIST (P-7, PD-94):
 * the `payslip_line` row with the person and period of the payslip it is written on —
 * the two keys the list filters by.
 */
export const settlementComponentRowSchema = payslipLineRowSchema.extend({
  person_id: id,
  person_name_ar: z.string().nullable().optional(),
  period_ref: periodString,
  adjustment_id: id.nullable().optional(),
  adjustment_status: z.enum(['pending', 'approved', 'cancelled']).nullable().optional(),
  adjustment_request: updateSettlementComponentInputSchema.nullable().optional(),
  adjustment_proposed_by: id.nullable().optional(),
  adjustment_approved_by: id.nullable().optional(),
  adjustment_reason: z.string().nullable().optional(),
  read_only: z.boolean().optional(),
  payroll_transmitted_difference_id: id.nullable().optional(),
})
export type SettlementComponentRow = z.infer<typeof settlementComponentRowSchema>

/** `GET /settlement-components?person=&period=` — both filters optional (PD-94). */
export const settlementComponentsListQuerySchema = z.strictObject({
  person: id.optional(),
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type SettlementComponentsListQuery = z.infer<typeof settlementComponentsListQuerySchema>

export const settlementComponentsListResponseSchema = z.strictObject({
  rows: z.array(settlementComponentRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: settlementComponentListTotalsSchema,
})
export type SettlementComponentsListResponse = z.infer<
  typeof settlementComponentsListResponseSchema
>

/** P-11's explicit acknowledgement of an already-transmitted payroll difference. */
export const acknowledgeTransmittedDifferenceSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().trim().min(3).max(1000),
})
export type AcknowledgeTransmittedDifferenceInput = z.infer<
  typeof acknowledgeTransmittedDifferenceSchema
>

/** Entity-scoped read model used by P-11 and the P-7 later-period فروقات workflow. */
export const payrollTransmittedDifferenceRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  person_id: id,
  accounting_period_id: id.nullable(),
  pay_cycle_id: id.nullable(),
  person_name_ar: z.string().nullable().optional(),
  period_ref: periodString,
  old_settlement_id: id,
  transmitted_file_id: id,
  old_net: moneyString,
  new_payroll_run_id: id,
  new_payslip_ids: z.array(id),
  new_net: moneyString,
  already_carried_amount: moneyString,
  signed_delta: moneyString,
  source_event_ids: z.array(id),
  status: z.enum(['open', 'acknowledged', 'superseded']),
  carry_status: z.enum(['open', 'acknowledged', 'linked', 'superseded']),
  created_at: instantString,
  acknowledged_by: id.nullable(),
  acknowledged_at: instantString.nullable(),
  reason_code_id: id.nullable(),
  note: z.string().nullable(),
  superseded_by: id.nullable(),
  superseded_at: instantString.nullable(),
  settlement_component_id: id.nullable(),
})
export type PayrollTransmittedDifferenceRow = z.infer<typeof payrollTransmittedDifferenceRowSchema>

export const payrollTransmittedDifferencesResponseSchema = z.strictObject({
  rows: z.array(payrollTransmittedDifferenceRowSchema),
})
export type PayrollTransmittedDifferencesResponse = z.infer<
  typeof payrollTransmittedDifferencesResponseSchema
>
