import { z } from 'zod'
import { dateString, id, reasonText } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { leaveRequestListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { leaveAccrualRule, leaveAccrualWindow } from './enums.js'
import {
  daysString,
  leaveBalanceRowSchema,
  leaveRequestRowSchema,
  leaveTierRowSchema,
  leaveTypeRowSchema,
} from './rows.js'

/** Conditions that can select a leave-tier ladder; the set is closed by the payroll rules. */
export const LEAVE_CONDITION_KINDS = ['none', 'hospitalised', 'medical_committee'] as const
export const LEAVE_TYPE_KINDS = ['annual', 'sick', 'bereavement', 'unpaid', 'other'] as const
export type LeaveTypeKind = (typeof LEAVE_TYPE_KINDS)[number]
export const LEAVE_TYPE_KIND_LABEL_AR = {
  annual: 'إجازة سنوية',
  sick: 'إجازة مرضية',
  bereavement: 'إجازة وفاة',
  unpaid: 'إجازة بدون راتب',
  other: 'أخرى',
} as const satisfies Record<LeaveTypeKind, string>
export type LeaveConditionKind = (typeof LEAVE_CONDITION_KINDS)[number]
export const LEAVE_CONDITION_KIND_LABEL_AR = {
  none: 'بدون شرط',
  hospitalised: 'دخول المستشفى',
  medical_committee: 'اللجنة الطبية',
} as const satisfies Record<LeaveConditionKind, string>

/** Extensible condition values still receive a human-safe generic label. */
export function leaveConditionLabelAr(condition: string): string {
  return LEAVE_CONDITION_KIND_LABEL_AR[condition as LeaveConditionKind] ?? 'شرط إضافي'
}

/**
 * `/leave-types`, `/leave-balances` and `/leave-requests` (spec §4, §2.7, A-7).
 *
 * A leave type is created with its tiers and its accrual window in one payload; the
 * completeness rule the editor renders inline is CONTIGUITY PER `condition_kind`
 * (spec §1.4 v1.1): tiers 2 and 3 of the statutory sick schedule share days 15–28 and
 * differ by condition, so a single from/to grid cannot express them.
 */

/** One tier in a save payload. `condition_kind` is open (`<extensible>`). */
export const leaveTierInputSchema = z.strictObject({
  sequence: z.int().positive(),
  from_day: z.int().positive(),
  to_day: z.int().nullable().default(null),
  /** A percentage as a decimal string, e.g. "100.00" (INV-5). */
  pay_percentage: daysString,
  condition_kind: z.string().min(1).default('none'),
  condition_evidence_required: z.boolean().default(false),
})
export type LeaveTierInput = z.infer<typeof leaveTierInputSchema>

/**
 * The contiguity finding A-7 renders inline. One per `condition_kind`: the days the
 * type's tiers fail to cover, and the message in both languages. `gap_from_day` /
 * `gap_to_day` name the hole.
 */
export const leaveContiguityErrorSchema = z.strictObject({
  condition_kind: z.string().min(1),
  gap_from_day: z.int().nullable(),
  gap_to_day: z.int().nullable(),
  message_ar: z.string().min(1),
  message_en: z.string().min(1),
})
export type LeaveContiguityError = z.infer<typeof leaveContiguityErrorSchema>

/** `POST /leave-types` — the type, its tiers and its accrual window (A-7). */
export const createLeaveTypeSchema = z.strictObject({
  kind: z.enum(LEAVE_TYPE_KINDS),
  name_ar: z.string().min(1),
  annual_entitlement_days: daysString,
  accrual_rule: leaveAccrualRule.default('monthly_pro_rata'),
  carries_over: z.boolean(),
  expires_with_contract_year: z.boolean(),
  balance_cap_days: daysString.nullable().default(null),
  requires_document: z.boolean().default(false),
  direct_grant: z.boolean().default(false),
  counts_toward_rest_week: z.boolean().default(true),
  window_kind: leaveAccrualWindow.default('per_contract_year'),
  tiers: z.array(leaveTierInputSchema).default([]),
})
export type CreateLeaveTypeInput = z.infer<typeof createLeaveTypeSchema>

/** `PUT /leave-types/{id}` — kind is immutable after creation. */
export const updateLeaveTypeSchema = createLeaveTypeSchema.omit({ kind: true })
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>

export const leaveTypeResponseSchema = z.strictObject({
  leave_type: leaveTypeRowSchema,
  tiers: z.array(leaveTierRowSchema),
  window_kind: leaveAccrualWindow,
  /** Empty when the type's tiers are contiguous per condition; A-7 renders these inline. */
  contiguity_errors: z.array(leaveContiguityErrorSchema),
})
export type LeaveTypeResponse = z.infer<typeof leaveTypeResponseSchema>

export const leaveTypesResponseSchema = z.strictObject({
  rows: z.array(leaveTypeRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type LeaveTypesResponse = z.infer<typeof leaveTypesResponseSchema>

/** `GET /leave-types` (spec §4). */
export const leaveTypesQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type LeaveTypesQuery = z.infer<typeof leaveTypesQuerySchema>

/** `GET /leave-balances?person=&as_of=`. */
export const leaveBalancesQuerySchema = z.strictObject({
  person: id,
  as_of: dateString,
  ...pageQuerySchema.shape,
})
export type LeaveBalancesQuery = z.infer<typeof leaveBalancesQuerySchema>

export const leaveBalancesResponseSchema = z.strictObject({
  rows: z.array(leaveBalanceRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type LeaveBalancesResponse = z.infer<typeof leaveBalancesResponseSchema>

/** `POST /leave-balances/opening` — phase 8 fills the opening rows. */
export const createLeaveBalanceOpeningSchema = z.strictObject({
  person_id: id,
  leave_type_id: id,
  as_of: dateString,
  opening_days: daysString,
  contract_year_anchor: dateString,
  reason_code_id: id.nullable().default(null),
})
export type CreateLeaveBalanceOpeningInput = z.infer<typeof createLeaveBalanceOpeningSchema>

/**
 * The opening-row response (F6, gate.md §2.2: «20+ workers granted exactly 48/24 h at once ⇒
 * flagged on opening-balance import, not a rule»). `mass_grant` is true when this row makes
 * the recent batch — same `as_of`, same leave type, identical `opening_days`, within the
 * window the service documents — reach the flag's count; `mass_grant_batch` names the batch
 * so the phase-8 importer can show it. Never a rule: nothing is refused, the row lands.
 */
export const leaveBalanceOpeningResponseSchema = z.strictObject({
  row: leaveBalanceRowSchema,
  mass_grant: z.boolean(),
  mass_grant_batch: z
    .strictObject({
      count: z.int().nonnegative(),
      opening_days: daysString,
      leave_type_id: id,
      as_of: dateString,
    })
    .nullable(),
})
export type LeaveBalanceOpeningResponse = z.infer<typeof leaveBalanceOpeningResponseSchema>

/** `POST /leave-requests`. */
export const createLeaveRequestSchema = z
  .strictObject({
    person_id: id,
    employment_contract_id: id,
    leave_type_id: id,
    from_date: dateString,
    to_date: dateString,
    days: daysString,
    document_key: z.string().nullable().default(null),
  })
  .superRefine((body, ctx) => {
    if (body.to_date < body.from_date) {
      ctx.addIssue({ code: 'custom', message: 'to_date must not precede from_date', path: ['to_date'] })
    }
  })
export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>

/**
 * `POST /leave-requests/{id}/approve | reject | cancel`.
 *
 * PD-372 (P5-T03 L3): an approval STATES the `condition_kind` its evidence supports —
 * `hospitalised`, `medical_committee`, or null for the unconditional tiers — and
 * `document_key` is that evidence. The service applies the tier ladder of that condition
 * (spec §2.7: contiguity per condition_kind); an approval naming an evidence-requiring
 * condition without a document is a 422. The mapping from a document to a condition is a
 * human's statement, never a filename guess.
 */
export const decideLeaveRequestSchema = z.strictObject({
  note: z.string().max(1000).nullable().default(null),
  document_key: z.string().nullable().default(null),
  condition_kind: z.string().min(1).max(40).nullable().default(null),
})
export type DecideLeaveRequestInput = z.infer<typeof decideLeaveRequestSchema>

/**
 * The approve response: the request, the tier applied PER DAY (`{sequence, pct,
 * condition_evidence_key}`) and the cap-at-balance flag (spec §1.4, §2.7).
 */
export const leaveRequestApproveResponseSchema = z.strictObject({
  request: leaveRequestRowSchema,
  tier_applied: z.array(z.unknown()),
  capped_at_balance: z.boolean(),
})
export type LeaveRequestApproveResponse = z.infer<typeof leaveRequestApproveResponseSchema>

export const leaveRequestResponseSchema = z.strictObject({ request: leaveRequestRowSchema })
export type LeaveRequestResponse = z.infer<typeof leaveRequestResponseSchema>

/**
 * `GET /leave-requests?person=&as_of=` — P-5's request LIST (PD-94). `person` narrows on
 * the request's person; `as_of` keeps requests whose `from_date` had begun by that date.
 */
export const leaveRequestsQuerySchema = z.strictObject({
  person: id.optional(),
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type LeaveRequestsQuery = z.infer<typeof leaveRequestsQuerySchema>

export const leaveRequestsResponseSchema = z.strictObject({
  rows: z.array(leaveRequestRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: leaveRequestListTotalsSchema,
})
export type LeaveRequestsResponse = z.infer<typeof leaveRequestsResponseSchema>

export const LEAVE_CORRECTION_KINDS = ['cancel', 'replace'] as const
export type LeaveCorrectionKind = (typeof LEAVE_CORRECTION_KINDS)[number]

const leaveCorrectionRangeSchema = z.strictObject({ from_date: dateString, to_date: dateString })

export const leaveCorrectionTierImpactSchema = z.strictObject({
  request_id: id,
  from_date: dateString,
  to_date: dateString,
  old_day_index_from: z.int().positive(),
  old_day_index_to: z.int().positive(),
  new_day_index_from: z.int().positive(),
  new_day_index_to: z.int().positive(),
  percentage_would_change: z.boolean(),
})
export type LeaveCorrectionTierImpact = z.infer<typeof leaveCorrectionTierImpactSchema>

export const leaveCorrectionQueueItemSchema = z.strictObject({
  review_queue_item_id: id,
  date: dateString,
  kind: z.string().min(1),
  status: z.string().min(1),
})
export type LeaveCorrectionQueueItem = z.infer<typeof leaveCorrectionQueueItemSchema>

/** Controlled back-office correction of an already approved leave (PD-698 extension). */
export const createLeaveCorrectionSchema = z.strictObject({
  kind: z.enum(LEAVE_CORRECTION_KINDS),
  ranges: z.array(leaveCorrectionRangeSchema).max(64),
  reason_code_id: id,
  note: reasonText,
}).superRefine((input, ctx) => {
  if (input.kind === 'cancel' && input.ranges.length !== 0) {
    ctx.addIssue({ code: 'custom', path: ['ranges'], message: 'cancel corrections have no retained ranges' })
  }
  if (input.kind === 'replace' && input.ranges.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['ranges'], message: 'replace corrections require retained ranges' })
  }
  for (const [index, range] of input.ranges.entries()) {
    if (range.to_date < range.from_date) {
      ctx.addIssue({ code: 'custom', path: ['ranges', index, 'to_date'], message: 'to_date must not precede from_date' })
    }
    const previous = input.ranges[index - 1]
    if (previous && range.from_date <= previous.to_date) {
      ctx.addIssue({ code: 'custom', path: ['ranges', index, 'from_date'], message: 'ranges must be sorted and non-overlapping' })
    }
  }
})
export type CreateLeaveCorrectionInput = z.infer<typeof createLeaveCorrectionSchema>

export const decideLeaveCorrectionSchema = z.strictObject({
  decision_note: z.string().trim().max(1000).nullable().default(null),
})
export type DecideLeaveCorrectionInput = z.infer<typeof decideLeaveCorrectionSchema>

export const leaveCorrectionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  original_leave_request_id: id,
  original_status: leaveRequestRowSchema.shape.status,
  kind: z.enum(LEAVE_CORRECTION_KINDS),
  status: z.enum(['proposed', 'approved', 'rejected', 'withdrawn']),
  reason_code_id: id,
  reason_name_ar: z.string().min(1),
  note: z.string().min(1),
  proposed_by: id,
  proposed_at: instantString,
  decided_by: id.nullable(),
  decided_at: instantString.nullable(),
  decision_note: z.string().nullable(),
  ranges: z.array(leaveCorrectionRangeSchema),
  replacement_request_ids: z.array(id),
  later_tier_impacts: z.array(leaveCorrectionTierImpactSchema),
  motivating_queue_items: z.array(leaveCorrectionQueueItemSchema),
})
export type LeaveCorrectionRow = z.infer<typeof leaveCorrectionRowSchema>

export const leaveCorrectionResponseSchema = z.strictObject({ correction: leaveCorrectionRowSchema })
export type LeaveCorrectionResponse = z.infer<typeof leaveCorrectionResponseSchema>

export const leaveCorrectionsQuerySchema = z.strictObject({ person: id, ...pageQuerySchema.shape })
export type LeaveCorrectionsQuery = z.infer<typeof leaveCorrectionsQuerySchema>

export const leaveCorrectionsResponseSchema = z.strictObject({
  rows: z.array(leaveCorrectionRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({ proposed_count: z.int().nonnegative(), approved_count: z.int().nonnegative() }),
})
export type LeaveCorrectionsResponse = z.infer<typeof leaveCorrectionsResponseSchema>

export const leaveCorrectionPreviewSchema = z.strictObject({
  attended_dates: z.array(dateString),
  non_working_dates: z.array(dateString),
  later_tier_impacts: z.array(leaveCorrectionTierImpactSchema),
})
export type LeaveCorrectionPreview = z.infer<typeof leaveCorrectionPreviewSchema>

export const leaveCorrectionPreviewQuerySchema = z.strictObject({
  kind: z.enum(LEAVE_CORRECTION_KINDS).optional(),
  ranges: z.preprocess((value) => {
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) as unknown } catch { return value }
  }, z.array(leaveCorrectionRangeSchema).max(64).optional()),
})
export type LeaveCorrectionPreviewQuery = z.infer<typeof leaveCorrectionPreviewQuerySchema>

/** Reason text is used by the reject/cancel path when the caller explains the decision. */
export const leaveDecisionReasonSchema = z.strictObject({
  reason: reasonText,
})
export type LeaveDecisionReason = z.infer<typeof leaveDecisionReasonSchema>
