import { z } from 'zod'
import { dateString, id, nameAr } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString } from '../attendance/enums.js'
import { attendanceSegmentSchema } from '../attendance/segment.js'
import { approvalStationRowSchema } from './chain.js'
import { approvalDecision, approvalSubjectKind, chainScopeKind, subjectFlag } from './enums.js'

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
  /** Arabic reason label is snapshotted by the history read, not re-looked up in a picker. */
  reason_ar: z.string().min(1).nullable(),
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

/** `POST /approvals/{station}/act` (spec §4). One subject; dual/rotating completion is
 *  resolved server-side (§2.2). `decision` is pinned to the literal `'approve'` — the
 *  single-subject refusal path is `rejectSchema` below, a DIFFERENT route with a
 *  MANDATORY reason (FR-WFL-3), never a value of this one. */
export const actSchema = z.strictObject({
  subject_kind: z.literal('daily_sheet'),
  subject_ref: id,
  decision: z.literal('approve'),
  /** PD-652/PD-655: ordered destinations chosen in the approval dialog. */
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
    kind: z.literal('daily_sheet'),
    ref: id,
    status: z.string().min(1),
    current_station_id: id.nullable(),
  }),
  moved_to_station: approvalStationRowSchema.nullable(),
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

/** The `.reject` response. `moved_to_station` is null when the sheet stepped back before its first station. */
export const rejectResponseSchema = z.strictObject({
  moved_to_station: approvalStationRowSchema.nullable(),
})
export type RejectResponse = z.infer<typeof rejectResponseSchema>

/** One flag on a daily-sheet worker row, with its Arabic reason (spec §2.5). */
const queueFlagSchema = z.strictObject({
  flag: subjectFlag,
  reason_ar: z.string().min(1),
})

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
  /** Exact action rows for this station visit; used to attribute delegated approvals. */
  action_ids: z.array(id),
})
export type ApprovalPathStep = z.infer<typeof approvalPathStepSchema>

/** Display-safe projection of the configured chain used to explain skipped stations. */
export const approvalPathStationSchema = z.strictObject({
  station_id: id,
  role_id: id,
  role_name_ar: z.string().min(1),
  station_kind: approvalStationRowSchema.shape.station_kind,
  required: z.boolean(),
  allows_dual: z.boolean(),
  sequence: z.int().min(1),
  turnaround_sla_hours: z.int().positive().nullable(),
})
export type ApprovalPathStation = z.infer<typeof approvalPathStationSchema>

/** One hop's destinations and whether this actor may carry the sheet through each. */
export const approvalRouteOptionSchema = z.strictObject({
  from_station_id: id,
  destinations: z.array(z.strictObject({
    station_id: id,
    eligible_for_carry_through: z.boolean(),
  })),
})
export type ApprovalRouteOption = z.infer<typeof approvalRouteOptionSchema>

export const dailySheetWorkerApprovalRowSchema = z.strictObject({
  attendance_record_id: id,
  person_id: id,
  person_name_ar: z.string().min(1),
  employment_contract_id: id,
  payable_seconds: nonNegativeInt,
  first_in_at: instantString.nullable(),
  last_out_at: instantString.nullable(),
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
  version: nonNegativeInt,
  /**
   * PD-673 R1, study §14: «Approval / portal payloads (`workflow/action.ts`) — Add
   * per-worker segments (or first-in/last-out plus count) for the sheet». READ-ONLY, and
   * beside the hours rather than instead of them, because `first_in_at`/`last_out_at` above
   * are the collapsed view and they cannot express a SPLIT SHIFT: a worker who worked
   * `08:00–12:00 · 14:00–18:00` has a first IN and a last OUT that describe a ten-hour day
   * in which he was absent for two. The sheet is signed by a person reading it, and
   * «signing» a rendering that hides a four-hour break in the middle of the day is exactly
   * the D5/R3 problem this model was written to end.
   *
   * SAME `AttendanceSegment` SHAPE as T-1 and T-4, so the approval chain and the grid can
   * never disagree about one man's afternoon — and `origin` rides along, because this is
   * the screen where «a supervisor accepted the roster's suggestion» has to stay visibly
   * distinct from «the machine punched him in» (D2). A supervisor approving a sheet of
   * 30 typed rows and one device row is signing two different kinds of fact.
   *
   * Every attendance row is segment-backed after the immediate cut-over.
   */
  segments: z.array(attendanceSegmentSchema),
  /**
   * PD-673 R9, study §12.0/§12.1: is this worker FIXED-PAY EXEMPT on this day? A fixed-pay
   * contract needs no segments (R1: attendance is not required of it), so it reaches the
   * approval inbox with `segments: []` and real hours — the same shape as a legacy
   * totals-only capture, and a supervisor reading two rows side by side cannot tell «his pay
   * is not measured by the clock» from «nobody timed him». So the row says which one it is,
   * and the screen prints «معفى من البصمة» (never a blank cell, never an enum key).
   *
   * THE SAME PREDICTED VERDICT T-9's print reads (`DailySheetPrintRow.contract_exempt`), read
   * through §12.0's ONE dated per-contract predicate `isFixedPayExempt` — the person flag AND
   * `pay_rate_kind = 'monthly'` AND the `fingerprint_exempt_policy` RESOLVED FOR THAT DATE.
   * It is per CONTRACT: a person exempt on a monthly contract is attendance-based on a
   * يوميات one, and the flag alone decides nothing.
   *
   * `false` is also «could not be proven»: the predicate never grants an exemption it could
   * not establish, so absence from the verdict map reads as `false` rather than as unknown.
   */
  contract_exempt: z.boolean(),
})
export type DailySheetWorkerApprovalRow = z.infer<typeof dailySheetWorkerApprovalRowSchema>

export const dailySheetChangeSnapshotSchema = z.strictObject({
  attendance_record_id: id,
  person_id: id,
  person_name_ar: z.string().min(1),
  employment_contract_id: id,
  payable_seconds: nonNegativeInt,
  actual_seconds: nonNegativeInt.nullable(),
  first_in_at: instantString.nullable(),
  last_out_at: instantString.nullable(),
  out_of_roster: z.boolean(),
  out_of_roster_accepted_by: id.nullable(),
  out_of_roster_accepted_at: instantString.nullable(),
  day_kind: z.string().nullable(),
  classification_source: z.string().nullable(),
  roster_seconds: nonNegativeInt.nullable(),
  ph_allowance_seconds: nonNegativeInt.nullable(),
  standard_day_applied: z.boolean().nullable(),
  qualifies_as_worked_day: z.boolean().nullable(),
  basic_seconds: nonNegativeInt.nullable(),
  overtime_seconds: nonNegativeInt.nullable(),
  rest_day_seconds: nonNegativeInt.nullable(),
  holiday_seconds: nonNegativeInt.nullable(),
  authorised_overtime_seconds: nonNegativeInt.nullable(),
  unauthorised_overtime_seconds: nonNegativeInt.nullable(),
  midnight_split_applied: z.boolean().nullable(),
  midnight_split_source: z.string().nullable(),
  source_flag: z.string().min(1),
})
export type DailySheetChangeSnapshot = z.infer<typeof dailySheetChangeSnapshotSchema>

export const dailySheetChangeRowSchema = z.strictObject({
  attendance_record_id: id,
  person_name_ar: z.string().min(1),
  before: dailySheetChangeSnapshotSchema.nullable(),
  after: dailySheetChangeSnapshotSchema.nullable(),
})

export const dailySheetChangeEventSchema = z.strictObject({
  event_type: z.enum(['changed_after_submit', 'returned_holder_edit', 'change_reconciled', 'approval_invalidated']),
  at: instantString,
  actor_id: id.nullable(),
  actor_display_name: z.string().min(1),
  source: z.enum(['user', 'job']),
  reason_code_id: id.nullable(),
  reason_ar: z.string().nullable(),
  before_fingerprint: z.string().nullable(),
  after_fingerprint: z.string().nullable(),
  rows: z.array(dailySheetChangeRowSchema),
})
export type DailySheetChangeEvent = z.infer<typeof dailySheetChangeEventSchema>

export const dailySheetApprovalResponseSchema = z.strictObject({
  daily_sheet_id: id,
  legal_entity_id: id,
  client_id: id,
  client_name_ar: z.string().min(1),
  site_id: id,
  site_name_ar: z.string().min(1),
  department_id: id,
  department_name_ar: z.string().min(1),
  sheet_date: dateString,
  sheet_status: z.string().min(1),
  instance_id: id.nullable(),
  cycle: nonNegativeInt.nullable(),
  state: z.enum(['unsigned', 'no_chain', 'at_station', 'returned', 'completed']),
  /** Which chain the fields below describe: the pinned chain of a live instance, else the
   *  effective chain for the sheet date of an open sheet (PD-720 §2). `invalid` names an effective
   *  chain that fails the §6.3 rules, so the sheet is blocked rather than routed to a fallback. */
  chain_status: z.enum(['available', 'missing', 'invalid']),
  chain_id: id.nullable(),
  chain_scope_kind: chainScopeKind.nullable(),
  chain_name_ar: nameAr.nullable(),
  chain_scope_name_ar: nameAr.nullable(),
  chain_stations: z.array(approvalPathStationSchema),
  /** Client-rep stations with no eligible linked external holder for this sheet's scope. */
  unstaffed_client_station_ids: z.array(id).optional(),
  current_station_id: id.nullable(),
  /** Station in the active head group at which this caller is eligible to act. */
  action_station_id: id.nullable(),
  current_station_since: instantString.nullable(),
  can_edit_returned: z.boolean(),
  submitted_by: id.nullable(),
  submitted_by_name_ar: z.string().min(1).nullable(),
  path: z.array(approvalPathStepSchema),
  allowed_next: z.array(approvalStationRowSchema),
  route_options: z.array(approvalRouteOptionSchema),
  dual_progress: z.strictObject({ required: nonNegativeInt, received: nonNegativeInt }).nullable(),
  latest_rejection: z.strictObject({ reason_code_id: id, reason_ar: z.string().min(1), note: z.string().nullable(), at: instantString }).nullable(),
  worker_count: nonNegativeInt,
  payable_seconds: nonNegativeInt,
  change_events: z.array(dailySheetChangeEventSchema),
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
  flagged: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  changed: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  /** Writes the batch exception-list receipt for this station and exact scope. */
  with_receipt: z.preprocess(
    (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : v),
    z.boolean().optional(),
  ),
  ...pageQuerySchema.shape,
})
export type ApprovalInboxQuery = z.infer<typeof approvalInboxQuerySchema>

const approvalInboxWorkerRowSchema = dailySheetWorkerApprovalRowSchema.extend({
  flags: z.array(queueFlagSchema),
})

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
  /** The group station where this caller may act; can differ from current_station_id on a return. */
  action_station_id: id,
  acting_for_user_id: id.nullable(),
  acting_for_display_name: z.string().min(1).nullable(),
  latest_rejection: z.strictObject({
    reason_code_id: id,
    note: z.string().nullable(),
    at: instantString,
    reason_ar: z.string().min(1),
  }).nullable(),
  worker_count: nonNegativeInt,
  payable_seconds: nonNegativeInt,
  flagged_count: nonNegativeInt,
  has_changes: z.boolean(),
  path: z.array(approvalPathStepSchema),
  workers: z.array(approvalInboxWorkerRowSchema),
})
export type ApprovalInboxRow = z.infer<typeof approvalInboxRowSchema>

export const approvalInboxResponseSchema = z.strictObject({
  rows: z.array(approvalInboxRowSchema),
  total_row_count: nonNegativeInt,
  flagged_count: nonNegativeInt,
  /** Server count for the exact station/department/date batch population, when requested. */
  batch_expected_count: nonNegativeInt.nullable(),
  view_receipt_id: id.nullable(),
  totals: z.strictObject({}),
})
export type ApprovalInboxResponse = z.infer<typeof approvalInboxResponseSchema>

/** T-4's day drawer asks only for the dated sheet's path and change summary. */
export const approvalDayPathQuerySchema = z.strictObject({
  department_id: id,
  date: dateString,
})
export type ApprovalDayPathQuery = z.infer<typeof approvalDayPathQuerySchema>

export const approvalDayPathResponseSchema = z.strictObject({
  sheet: z.strictObject({
    daily_sheet_id: id,
    instance_id: id.nullable(),
    cycle: nonNegativeInt.nullable(),
    state: z.enum(['unsigned', 'no_chain', 'at_station', 'returned', 'completed']),
    current_station_id: id.nullable(),
    current_station_since: instantString.nullable(),
    chain_stations: z.array(approvalPathStationSchema),
    unstaffed_client_station_ids: z.array(id).optional(),
    path: z.array(approvalPathStepSchema),
    change_events: z.array(dailySheetChangeEventSchema),
  }).nullable(),
})
export type ApprovalDayPathResponse = z.infer<typeof approvalDayPathResponseSchema>

/** Filters for the inbox, narrowed by the caller's active data scopes. */
export const approvalInboxFilterOptionsSchema = z.strictObject({
  clients: z.array(z.strictObject({ id, name_ar: z.string().min(1) })),
  sites: z.array(z.strictObject({ id, name_ar: z.string().min(1), client_id: id })),
  departments: z.array(z.strictObject({ id, name_ar: z.string().min(1), site_id: id })),
  stations: z.array(z.strictObject({
    id,
    name_ar: z.string().min(1),
    station_kind: approvalStationRowSchema.shape.station_kind,
    turnaround_sla_hours: z.int().positive().nullable(),
  })),
})
export type ApprovalInboxFilterOptions = z.infer<typeof approvalInboxFilterOptionsSchema>

export const workflowReasonCodesResponseSchema = z.strictObject({
  rows: z.array(z.strictObject({ id, name_ar: z.string().min(1), requires_note: z.boolean() })),
})
export type WorkflowReasonCodesResponse = z.infer<typeof workflowReasonCodesResponseSchema>

/** The station queue is now a filtered view of sheet instances, never record rows. */
export const approvalQueueQuerySchema = approvalInboxQuerySchema
export const approvalQueueRowSchema = approvalInboxRowSchema
export const approvalQueueResponseSchema = approvalInboxResponseSchema
export type ApprovalQueueQuery = ApprovalInboxQuery
export type ApprovalQueueRow = ApprovalInboxRow
export type ApprovalQueueResponse = ApprovalInboxResponse
