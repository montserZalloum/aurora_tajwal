import { z } from 'zod'
import { dateString, id } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString } from '../attendance/enums.js'
import { approvalStationRowSchema } from './chain.js'
import { clientApprovalRowSchema } from './client-approval.js'
import { approvalDecision, approvalSubjectKind, clientApprovalState, subjectFlag } from './enums.js'

/**
 * The station queue and the one-subject act/reject path (spec §2.2, §2.4, §2.8; C-1's
 * history drawer, A-14's RP-4 timeline). `approval_action` (0601) column for column —
 * append-only, AD-3 — plus the queue read and the two write responses.
 */

const nonNegativeInt = z.int().nonnegative()

/** `approval_action` (0601), column for column. Never updated (AD-3) — this row schema
 *  describes what a SELECT returns, not a body any route accepts. */
export const approvalActionRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  subject_kind: approvalSubjectKind,
  subject_ref: id,
  /** NULL only for `subject_kind = 'accounting_period'` (§2.3 — a payroll object has no
   *  station, only `proposed_by`/`approved_by`). */
  station_id: id.nullable(),
  actor_id: id,
  /** "Who acted FOR whom" (§2.8) — null unless this action ran under a delegation. */
  acting_for_user_id: id.nullable(),
  delegation_id: id.nullable(),
  decision: approvalDecision,
  /** NOT NULL when `decision = 'reject'` (FR-WFL-3, `approval_action_reject_has_reason`). */
  reason_code_id: id.nullable(),
  note: z.string().nullable(),
  at: instantString,
  batch_id: id.nullable(),
  instance_id: id.nullable(),
  group_id: id.nullable(),
  carried: z.boolean(),
  from_station_id: id.nullable(),
  to_station_id: id.nullable(),
  /** `payable_seconds` frozen at the moment of the action (FR-WFL-3: "the number
   *  untouched" is provable after the fact) — null for a subject kind with no seconds. */
  subject_hours_snapshot: z.int().nullable(),
})
export type ApprovalActionRow = z.infer<typeof approvalActionRowSchema>

/** One row of `GET /approvals/{subject_kind}/{subject_ref}/history` — the action row
 *  plus the two display names C-1's history and A-14/RP-4's timeline show («نيابةً عن»,
 *  spec §2.8). */
export const approvalActionHistoryRowSchema = z.strictObject({
  ...approvalActionRowSchema.shape,
  actor_display_name: z.string().min(1),
  acting_for_display_name: z.string().min(1).nullable(),
})
export type ApprovalActionHistoryRow = z.infer<typeof approvalActionHistoryRowSchema>

export const historyResponseSchema = z.strictObject({
  rows: z.array(approvalActionHistoryRowSchema),
  total_row_count: nonNegativeInt,
  totals: z.strictObject({}),
})
export type HistoryResponse = z.infer<typeof historyResponseSchema>

/** `GET /approvals/{subject_kind}/{subject_ref}/history` (spec §4). */
export const historyQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type HistoryQuery = z.infer<typeof historyQuerySchema>

/**
 * `POST /approvals/submit` (P6-FIX-03; spec §2.2: "submit (creator, or automatic for
 * آلي/مقترح)"). The creator's own submission of one or more `attendance_record` rows
 * into their department's chain — `captured`/`reopened` → `in_chain` @ the first
 * station, the SAME transition the daily-sheet SIGN path fires without a route of its
 * own (`ApprovalService.submit`, called both here and from `sync`'s
 * `dailySheetSignedHooks`). `subject_kind` is a literal, not `approvalSubjectKind`:
 * spec §2.2's submit is an `attendance_record`-only transition — an
 * `accounting_period`/`leave_request`/`advance` object has its own propose/submit path
 * (§2.3, §2.7), never this route.
 */
export const submitSchema = z.strictObject({
  subject_kind: z.literal('attendance_record'),
  subject_refs: z.array(id).min(1),
})
export type SubmitInput = z.infer<typeof submitSchema>

const submitSkipReason = z.enum(['not_captured', 'no_chain'])

/**
 * The `.submit` response. A subject NOT `captured`/`reopened` (already `in_chain`,
 * `approved`, or unknown to the caller's own entity — tenancy is a 404 before this
 * schema is ever reached) skips with `not_captured`; a `captured`/`reopened` subject
 * whose department (or its site/client/legal-entity ancestor, §2.1) names no
 * `approval_chain` skips with `no_chain` — `submit` never throws `ChainNotResolved`
 * for this (that code stays `ChainService.resolve`'s own, a route the caller can act
 * on directly; a bulk submission must not roll back every OTHER subject's move over
 * one subject's missing chain configuration).
 */
export const submitResponseSchema = z.strictObject({
  submitted: nonNegativeInt,
  skipped: z.array(
    z.strictObject({
      attendance_record_id: id,
      reason: submitSkipReason,
    }),
  ),
})
export type SubmitResponse = z.infer<typeof submitResponseSchema>

/** `POST /approvals/{station}/act` (spec §4). One subject; dual/rotating completion is
 *  resolved server-side (§2.2). `decision` is pinned to the literal `'approve'` — the
 *  single-subject refusal path is `rejectSchema` below, a DIFFERENT route with a
 *  MANDATORY reason (FR-WFL-3), never a value of this one. */
export const actSchema = z.strictObject({
  subject_kind: approvalSubjectKind,
  subject_ref: id,
  decision: z.literal('approve'),
  /** PD-633/636: ordered destinations chosen in the approval dialog. */
  route: z.array(id).default([]),
  note: z.string().max(1000).nullable().default(null),
})
export type ActInput = z.input<typeof actSchema>

/**
 * The `.act` response. `subject.status` is deliberately a plain non-empty string, not
 * `attendanceStatus`: §2.3 — an `accounting_period`/`leave_request`/`advance` subject
 * carries ITS OWN status vocabulary (phase 5's), so the one field this response can
 * offer every subject kind is "whatever this object's status column says", not a union
 * of four unrelated closed sets.
 */
export const actResponseSchema = z.strictObject({
  subject: z.strictObject({
    kind: approvalSubjectKind,
    ref: id,
    status: z.string().min(1),
    current_station_id: id.nullable(),
  }),
  moved_to_station: approvalStationRowSchema.nullable(),
  client_approval: clientApprovalRowSchema.nullable(),
  dual_progress: z.strictObject({ required: nonNegativeInt, received: nonNegativeInt }).nullable(),
})
export type ActResponse = z.infer<typeof actResponseSchema>

/** `POST /approvals/{subject_kind}/{subject_ref}/reject` (spec §2.2, §4). One worker,
 *  one day, ONE station back — `reason_code_id` mandatory (FR-WFL-3), never omitted the
 *  way `actSchema.note` may be. */
export const rejectSchema = z.strictObject({
  station_id: id,
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type RejectInput = z.infer<typeof rejectSchema>

/** The `.reject` response. `moved_to_station` is null when the subject stepped back to
 *  `captured` (no station before the first one, §2.2); `client_approval_state` is null
 *  when the chain has no client station or the rejection did not touch it (§2.4). */
export const rejectResponseSchema = z.strictObject({
  moved_to_station: approvalStationRowSchema.nullable(),
  client_approval_state: clientApprovalState.nullable(),
})
export type RejectResponse = z.infer<typeof rejectResponseSchema>

/** One flag on a queue row, with its own Arabic reason (spec §2.5). */
const queueFlagSchema = z.strictObject({
  flag: subjectFlag,
  reason_ar: z.string().min(1),
})

/** `GET /approvals/{station}/queue?...` (spec §4). `page`/`limit` are URL strings —
 *  coerced the way `queue.ts`'s `age`/`overdue` and `sync.ts`'s `limit` already are
 *  (PD-294/PD-300): `zodBody` does no coercion of its own. */
export const approvalQueueQuerySchema = z.strictObject({
  department_id: id.optional(),
  date_from: dateString.optional(),
  date_to: dateString.optional(),
  flagged: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  /** Writes a `station_view_receipt` for this actor/scope (spec §4, §2.5's bulk rule). */
  with_receipt: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  ...pageQuerySchema.shape,
})
export type ApprovalQueueQuery = z.infer<typeof approvalQueueQuerySchema>

/** One row of the station queue (spec §2.5's flag rail, C-1/A-14's grid). */
export const approvalQueueRowSchema = z.strictObject({
  attendance_record_id: id,
  person_id: id,
  person_display_name: z.string().min(1),
  entry_date: dateString,
  payable_seconds: z.int().nonnegative(),
  device_seconds: z.int().nonnegative(),
  status: z.string().min(1),
  current_station_since: instantString.nullable(),
  flags: z.array(queueFlagSchema),
  client_approval: z
    .strictObject({
      state: clientApprovalState,
      required_approvals: z.int().min(1).max(2),
      received: nonNegativeInt,
    })
    .nullable(),
})
export type ApprovalQueueRow = z.infer<typeof approvalQueueRowSchema>

export const approvalQueueResponseSchema = z.strictObject({
  rows: z.array(approvalQueueRowSchema),
  total_row_count: nonNegativeInt,
  flagged_count: nonNegativeInt,
  /** Set only when `?with_receipt=true` wrote one this call (spec §4). */
  view_receipt_id: id.nullable(),
  totals: z.strictObject({}),
})
export type ApprovalQueueResponse = z.infer<typeof approvalQueueResponseSchema>

/** One station in the actual path, including steps later popped by a rejection. */
export const approvalPathStepSchema = z.strictObject({
  ordinal: nonNegativeInt,
  station_id: id,
  station_kind: approvalStationRowSchema.shape.station_kind,
  role_id: id,
  group_id: id,
  required: z.boolean(),
  entered_at: instantString,
  popped_at: instantString.nullable(),
  carried: z.boolean(),
})
export type ApprovalPathStep = z.infer<typeof approvalPathStepSchema>

export const dailySheetWorkerApprovalRowSchema = z.strictObject({
  attendance_record_id: id,
  person_id: id,
  person_name_ar: z.string().min(1),
  employment_contract_id: id,
  payable_seconds: nonNegativeInt,
  manual_in_at: instantString.nullable(),
  manual_out_at: instantString.nullable(),
  first_in_at: instantString.nullable(),
  last_out_at: instantString.nullable(),
  times_unknown: z.boolean(),
  out_of_roster: z.boolean(),
  out_of_roster_accepted: z.boolean(),
  day_kind: z.string().nullable(),
  basic_seconds: nonNegativeInt.nullable(),
  overtime_seconds: nonNegativeInt.nullable(),
  rest_day_seconds: nonNegativeInt.nullable(),
  holiday_seconds: nonNegativeInt.nullable(),
  authorised_overtime_seconds: nonNegativeInt.nullable(),
  unauthorised_overtime_seconds: nonNegativeInt.nullable(),
  source_flag: z.string().min(1),
})
export type DailySheetWorkerApprovalRow = z.infer<typeof dailySheetWorkerApprovalRowSchema>

export const dailySheetApprovalResponseSchema = z.strictObject({
  daily_sheet_id: id,
  legal_entity_id: id,
  client_id: id,
  site_id: id,
  department_id: id,
  department_name_ar: z.string().min(1),
  sheet_date: dateString,
  sheet_status: z.string().min(1),
  instance_id: id.nullable(),
  cycle: nonNegativeInt.nullable(),
  state: z.enum(['unsigned', 'no_chain', 'at_station', 'returned', 'completed']),
  chain_id: id.nullable(),
  current_station_id: id.nullable(),
  current_station_since: instantString.nullable(),
  submitted_by: id.nullable(),
  path: z.array(approvalPathStepSchema),
  allowed_next: z.array(approvalStationRowSchema),
  latest_rejection: z.strictObject({ reason_code_id: id, note: z.string().nullable(), at: instantString }).nullable(),
  workers: z.array(dailySheetWorkerApprovalRowSchema),
})
export type DailySheetApprovalResponse = z.infer<typeof dailySheetApprovalResponseSchema>

export const approvalInboxQuerySchema = z.strictObject({
  client_id: id.optional(),
  site_id: id.optional(),
  department_id: id.optional(),
  date_from: dateString.optional(),
  date_to: dateString.optional(),
  station_id: id.optional(),
  ...pageQuerySchema.shape,
})
export type ApprovalInboxQuery = z.infer<typeof approvalInboxQuerySchema>

export const approvalInboxRowSchema = z.strictObject({
  daily_sheet_id: id,
  instance_id: id,
  cycle: nonNegativeInt,
  state: z.enum(['at_station', 'returned']),
  client_id: id,
  client_name_ar: z.string().min(1),
  site_id: id,
  site_name_ar: z.string().min(1),
  department_id: id,
  department_name_ar: z.string().min(1),
  sheet_date: dateString,
  submitted_by: id,
  submitted_by_name_ar: z.string().min(1),
  current_station_id: id,
  current_station_kind: approvalStationRowSchema.shape.station_kind,
  current_station_since: instantString,
  acting_for_user_id: id.nullable(),
  latest_rejection: z.strictObject({
    reason_code_id: id,
    note: z.string().nullable(),
    at: instantString,
  }).nullable(),
  worker_count: nonNegativeInt,
  payable_seconds: nonNegativeInt,
  path: z.array(approvalPathStepSchema),
  workers: z.array(dailySheetWorkerApprovalRowSchema),
})
export type ApprovalInboxRow = z.infer<typeof approvalInboxRowSchema>

export const approvalInboxResponseSchema = z.strictObject({
  rows: z.array(approvalInboxRowSchema),
  total_row_count: nonNegativeInt,
  totals: z.strictObject({}),
})
export type ApprovalInboxResponse = z.infer<typeof approvalInboxResponseSchema>
