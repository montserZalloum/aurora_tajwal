import { z } from 'zod'
import { instantString } from '../attendance/enums.js'
import { Dec } from '../money.js'
import { dateString, id, moneyString, periodString } from '../common.js'
import { TRANSFER_KINDS } from '../payroll/enums.js'

export const OPENING_PLAN_KINDS = [
  'advance_plan','withheld_unvouchered','suspense','leave_balance','ss_registered_wage','hire_date','in_flight_transfer','open_review_item',
] as const
export const OPENING_PLAN_STATUSES = ['entered','verified','posted','void'] as const
export const OPENING_INSTALLMENT_STATES = ['posted_before_cutover','scheduled'] as const
export const OPEN_REVIEW_KINDS = [
  'advance_recovery','negative_net','ss_pot_divergence','roster_exceeds_nominal',
  'unauthorised_overtime','cross_statement_duplicate','negative_rest_gap',
] as const

const provenance = {
  person_id: id,
  employment_contract_id: id.nullable().optional(),
  source_ref: z.string().trim().min(1),
  note: z.string().nullable().optional(),
}
const positiveMoney = moneyString.refine((amount) => new Dec(amount).greaterThan('0'), 'amount must be positive')
const twoPlaceMoney = z.string().regex(/^-?\d+(?:\.\d{1,2})?$/, 'amount allows at most two decimal places')
const daysString = z.string().regex(/^-?\d+(?:\.\d{1,2})?$/, 'days allow at most two decimal places')

export const openingBalanceInstallmentInputSchema = z.strictObject({
  sequence: z.int().positive(),
  due_period: periodString,
  amount: positiveMoney,
  state: z.enum(OPENING_INSTALLMENT_STATES),
  posted_reference: z.string().nullable().optional(),
})
export type OpeningBalanceInstallmentInput = z.infer<typeof openingBalanceInstallmentInputSchema>

const advancePlanSchema = z.strictObject({
  ...provenance,
  kind: z.literal('advance_plan'),
  amount: positiveMoney,
  voucher_no: z.string().trim().min(1),
  voucher_date: dateString.nullable().optional(),
  disbursed_channel: z.enum(['bank','cash','exchange_house','wallet']),
  installments_total: z.int().min(1),
  installments_posted: z.int().nonnegative(),
  installments: z.array(openingBalanceInstallmentInputSchema).min(1).optional(),
}).superRefine((plan, ctx) => {
  if (plan.installments_posted > plan.installments_total) {
    ctx.addIssue({ code: 'custom', path: ['installments_posted'], message: 'posted installments exceed total installments' })
  }
  if (plan.installments && plan.installments.length !== plan.installments_total) {
    ctx.addIssue({ code: 'custom', path: ['installments'], message: 'installment count must equal installments_total' })
  }
  if (plan.installments) {
    const posted = plan.installments.filter((row) => row.state === 'posted_before_cutover').length
    if (posted !== plan.installments_posted) {
      ctx.addIssue({ code: 'custom', path: ['installments_posted'], message: 'posted installment count does not match installment states' })
    }
    const sum = plan.installments.reduce((total, row) => total.plus(new Dec(row.amount)), new Dec('0'))
    if (!sum.eq(new Dec(plan.amount))) {
      ctx.addIssue({ code: 'custom', path: ['installments'], message: 'installments must sum exactly to amount' })
    }
    const sequences = plan.installments.map((row) => row.sequence)
    if (new Set(sequences).size !== sequences.length) {
      ctx.addIssue({ code: 'custom', path: ['installments'], message: 'installment sequences must be unique' })
    }
  }
})

export const openingBalancePlanCreateSchema = z.discriminatedUnion('kind', [
  advancePlanSchema,
  z.strictObject({ ...provenance, kind: z.literal('withheld_unvouchered'), amount: twoPlaceMoney.refine((v) => new Dec(v).greaterThan(0)) }),
  z.strictObject({ ...provenance, kind: z.literal('suspense'), amount: twoPlaceMoney.refine((v) => new Dec(v).greaterThan('0'), 'amount must be positive'), hold_reason_code_id: id, held_since: dateString.nullable().optional() }),
  z.strictObject({ ...provenance, kind: z.literal('leave_balance'), days: daysString, leave_type_id: id, contract_year_anchor: dateString, expires_on: dateString.nullable().optional() }),
  z.strictObject({ ...provenance, kind: z.literal('ss_registered_wage'), amount: positiveMoney, ss_enrolled: z.boolean(), ss_number: z.string().nullable().optional(), ss_enrolled_from: dateString.nullable().optional() }).superRefine((plan, ctx) => {
    if (!plan.ss_enrolled && plan.ss_enrolled_from != null) {
      ctx.addIssue({ code: 'custom', path: ['ss_enrolled_from'], message: 'an unenrolled person cannot have an enrollment date' })
    }
  }),
  z.strictObject({ ...provenance, kind: z.literal('hire_date'), hire_date: dateString }),
  z.strictObject({
    ...provenance,
    kind: z.literal('in_flight_transfer'),
    transfer_from_ref: z.union([z.strictObject({ payslip_id: id }), z.strictObject({ department_id: id, period: periodString })]),
    transfer_to_ref: z.union([z.strictObject({ payslip_id: id }), z.strictObject({ department_id: id, period: periodString })]),
    transfer_kind: z.enum(TRANSFER_KINDS),
    transfer_seconds: z.int().positive().optional(),
    amount: positiveMoney.optional(),
  }).superRefine((plan, ctx) => {
    const hoursKind = plan.transfer_kind === 'نقل_department_hours'
    if (hoursKind && (plan.transfer_seconds == null || plan.amount !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['transfer_seconds'], message: 'hours transfers require seconds and cannot carry an amount' })
    }
    if (!hoursKind && (plan.amount == null || plan.transfer_seconds !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'amount transfers require an amount and cannot carry seconds' })
    }
  }),
  z.strictObject({ ...provenance, kind: z.literal('open_review_item'), review_kind: z.enum(OPEN_REVIEW_KINDS), review_subject_ref: z.record(z.string(), z.unknown()) }),
])
export type OpeningBalancePlanCreate = z.infer<typeof openingBalancePlanCreateSchema>

export const openingBalancePlanRowSchema = z.strictObject({
  id,
  batch_id: id,
  legal_entity_id: id,
  person_id: id,
  employment_contract_id: id.nullable(),
  kind: z.enum(OPENING_PLAN_KINDS),
  status: z.enum(OPENING_PLAN_STATUSES),
  amount: moneyString.nullable(),
  days: daysString.nullable(),
  leave_type_id: id.nullable(),
  contract_year_anchor: dateString.nullable(),
  expires_on: dateString.nullable(),
  voucher_no: z.string().nullable(),
  voucher_date: dateString.nullable(),
  disbursed_channel: z.enum(['bank','cash','exchange_house','wallet']).nullable(),
  installments_total: z.int().nullable(),
  installments_posted: z.int().nullable(),
  installments: z.array(openingBalanceInstallmentInputSchema).min(1).optional(),
  hold_reason_code_id: id.nullable(),
  held_since: dateString.nullable(),
  ss_enrolled: z.boolean().nullable(),
  ss_number: z.string().nullable(),
  ss_enrolled_from: dateString.nullable(),
  hire_date: dateString.nullable(),
  transfer_from_ref: z.union([
    z.strictObject({ payslip_id: id }),
    z.strictObject({ department_id: id, period: periodString }),
  ]).nullable(),
  transfer_to_ref: z.union([
    z.strictObject({ payslip_id: id }),
    z.strictObject({ department_id: id, period: periodString }),
  ]).nullable(),
  transfer_kind: z.enum(TRANSFER_KINDS).nullable(),
  transfer_seconds: z.int().nullable(),
  review_kind: z.enum(OPEN_REVIEW_KINDS).nullable(),
  review_subject_ref: z.record(z.string(), z.unknown()).nullable(),
  source_ref: z.string().min(1),
  note: z.string().nullable(),
  entered_by: id,
  entered_at: instantString,
  verified_by: id.nullable(),
  verified_at: instantString.nullable(),
  /** The users' display names, resolved by the read (never a raw ULID on screen). */
  entered_by_display_name: z.string().nullable().optional(),
  verified_by_display_name: z.string().nullable().optional(),
  posted_at: instantString.nullable(),
  posted_ref: z.record(z.string(), z.unknown()).nullable(),
  void_reason_code_id: id.nullable(),
  voided_by: id.nullable(),
  voided_at: instantString.nullable(),
  superseded_by_plan_id: id.nullable(),
})
export type OpeningBalancePlanRow = z.infer<typeof openingBalancePlanRowSchema>

export const verifyOpeningBalancePlanRequestSchema = z.strictObject({ note: z.string().max(1000).nullable().optional() })
export type VerifyOpeningBalancePlanRequest = z.infer<typeof verifyOpeningBalancePlanRequestSchema>
export const voidOpeningBalancePlanRequestSchema = z.strictObject({ reason_code_id: id, note: z.string().min(3).max(1000) })
export type VoidOpeningBalancePlanRequest = z.infer<typeof voidOpeningBalancePlanRequestSchema>
