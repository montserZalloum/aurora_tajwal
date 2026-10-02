import { z } from 'zod'
import { dateString, id, reasonText } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { subjectFlag } from './enums.js'

/**
 * Bulk approval — approve-all-except-flagged (spec §2.5, PRD §5.6 "Approval at scale").
 * `approval_batch` (0601) column for column, plus the request/response shapes the
 * server-side count check (`CountMismatch`) and the exceptions-viewed gate
 * (`ExceptionsNotViewed`) both read.
 */

const nonNegativeInt = z.int().nonnegative()

/** `approval_batch` (0601), column for column. Never updated (AD-3, the same
 *  append-only privilege `approval_action` carries). */
export const approvalBatchRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  station_id: id,
  actor_id: id,
  acting_for_user_id: id.nullable(),
  at: instantString,
  scope_ref: z.record(z.string(), z.unknown()),
  subject_count: nonNegativeInt,
  excluded_flagged_count: nonNegativeInt,
  filter: z.record(z.string(), z.unknown()),
  reason: reasonText,
  /** NOT NULL by SERVICE rule (not a CHECK) once `subject_count` exceeds
   *  `workflow_setting.batch_view_threshold` — spec §2.5 step 5. */
  view_receipt_id: id.nullable(),
  duration_ms: z.int().nonnegative().nullable(),
})
export type ApprovalBatchRow = z.infer<typeof approvalBatchRowSchema>

/**
 * `POST /approvals/{station}/batch` (spec §2.5, §4). `expected_count` is the number the
 * BUTTON stated — the server recomputes it server-side over the full set (never the
 * client's page, CONVENTIONS §4) and refuses with `CountMismatch` if they disagree, so a
 * stale screen cannot approve something nobody looked at.
 */
export const batchSchema = z.strictObject({
  scope: z.strictObject({
    department_id: id,
    date_from: dateString,
    date_to: dateString,
  }),
  filter: z.strictObject({
    /** Always `true` — spec §2.5 names no other filter mode. A literal, not a boolean,
     *  so a future "include flagged" mode is a new field the schema can add rather than
     *  a silent reinterpretation of `false`. */
    exclude_flagged: z.literal(true),
    kinds: z.array(subjectFlag).optional(),
  }),
  expected_count: nonNegativeInt,
  reason: reasonText,
  /** One shared destination and carry-through route for daily-sheet batches (PD-652). */
  route: z.array(id).optional(),
  /** Satisfies `ExceptionsNotViewed` when the batch is over `batch_view_threshold`
   *  (spec §2.5 step 5) — the receipt `queueQuerySchema`'s `with_receipt=true` wrote. */
  view_receipt_id: id.optional(),
})
export type BatchInput = z.infer<typeof batchSchema>

/** One subject the batch excluded, with why (spec §2.5: "the response can say why a day
 *  stayed behind"). */
const batchExcludedRowSchema = z.strictObject({
  attendance_record_id: id,
  person_id: id,
  entry_date: dateString,
  flags: z.array(z.strictObject({ flag: subjectFlag, reason_ar: z.string().min(1) })),
})

/** The batch response (spec §2.5 step 7). `approved_count + excluded.length` equals the
 *  request's `expected_count`, by construction — the same set the `CountMismatch` check
 *  validated before the transaction opened. */
export const batchResponseSchema = z.strictObject({
  batch_id: id,
  approved_count: nonNegativeInt,
  excluded: z.array(batchExcludedRowSchema),
  duration_ms: z.int().nonnegative(),
})
export type BatchResponse = z.infer<typeof batchResponseSchema>
