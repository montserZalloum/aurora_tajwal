import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'
import { instantString } from '../attendance/enums.js'
import { attendanceSegmentSchema } from '../attendance/segment.js'
import { ATTENDANCE_DAY_STATUSES } from '../attendance/day-facts.js'
import { approvalPathStationSchema, approvalPathStepSchema, approvalRouteOptionSchema, dailySheetChangeEventSchema } from './action.js'
import { approvalStationRowSchema } from './chain.js'
import { pageQuerySchema } from '../pagination.js'
import { advanceRowSchema, leaveBalanceRowSchema } from '../payroll/rows.js'
import { createAdvanceSchema } from '../payroll/advance.js'
import { createLeaveRequestSchema } from '../payroll/leave.js'
import { subjectFlag } from './enums.js'
import { attendanceApprovalReasonSchema } from './attendance-approval.js'

/**
 * The two portals (spec §2.10, C-1/C-2/S-1). Every read here is SCOPED and AUDITED
 * (CONVENTIONS §4: reads of person-identifying data are audited; spec §2.10: one
 * `audit_event(action = read)` per sheet VIEW, not per cell) — this module describes
 * the shapes, the scoping and the audit write are api/src's.
 */

const nonNegativeInt = z.int().nonnegative()

/** `GET /portal/client/sheets/daily?department_id=&date=` (spec §2.10, §4). */
export const clientSheetDailyQuerySchema = z.strictObject({
  department_id: id,
  date: dateString,
  with_receipt: z.preprocess(
    (value) => value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value,
    z.boolean().optional(),
  ),
})
export type ClientSheetDailyQuery = z.infer<typeof clientSheetDailyQuerySchema>

/** `GET /portal/client/sheets/monthly?department_id=&period=` (spec §2.10, §4). */
export const clientSheetMonthlyQuerySchema = z.strictObject({
  department_id: id,
  period: periodString,
  with_receipt: z.preprocess(
    (value) => value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : value,
    z.boolean().optional(),
  ),
})
export type ClientSheetMonthlyQuery = z.infer<typeof clientSheetMonthlyQuerySchema>

/**
 * One row of a client sheet (spec §2.10). `.strictObject()` is the assertion this row
 * NEVER carries `national_id`, `pay_rate`, `ss_registered_wage` or a bank/wallet
 * field — CONVENTIONS §4's "field visibility is projection filtering server-side" for
 * an audience that gets none of PRD §7.3's four sensitive fields at any visibility,
 * not even masked (`external_client_rep`/`external_client_admin` are `hidden` on every
 * one, `matrix.ts`'s `FIELD_GRID`): a strict schema refuses the payload outright if a
 * service ever attaches one by accident, rather than silently shipping it to a browser
 * outside the company.
 *
 * PD-673 R1/D2, the row is not a NUMBER. A client approver is signing hours they did
 * not watch being produced, so `segments` travels with every row: the effective
 * (attributed, not superseded, not held) segments the `payable_seconds` were computed
 * from, each carrying its own `origin`, so an accepted roster suggestion stays visibly
 * «accepted by a supervisor» instead of arriving as an anonymous total. The schema
 * REUSES `attendanceSegmentSchema` rather than re-typing it — `attendance_segment` is one
 * shape for every reader, and a second copy here is a second chance to widen it. The
 * projections that produce it are the api's (`client-portal.service.ts` reads the SAME
 * effective-segment set the grid does).
 */
export const clientSheetRowSchema = z.strictObject({
  daily_sheet_id: id,
  attendance_record_id: id,
  person_id: id,
  person_display_name: z.string().min(1),
  entry_date: dateString,
  payable_seconds: z.int().nonnegative(),
  device_seconds: z.int().nonnegative(),
  /** PD-673 R1/D2 — the effective segments behind `payable_seconds`, in order. */
  segments: z.array(attendanceSegmentSchema),
  flags: z.array(z.strictObject({ flag: subjectFlag, reason_ar: z.string().min(1) })),
})
export type ClientSheetRow = z.infer<typeof clientSheetRowSchema>

/** One dated sheet visible to C-1/C-2. Actions target this id, never a worker row. */
export const clientPortalSheetSchema = z.strictObject({
  daily_sheet_id: id,
  sheet_date: dateString,
  instance_id: id.nullable(),
  cycle: nonNegativeInt.nullable(),
  state: z.enum(['unsigned', 'no_chain', 'at_station', 'returned', 'completed']),
  current_station_id: id.nullable(),
  current_station_since: instantString.nullable(),
  /** Station in the active head group where this client user is eligible to act. */
  action_station_id: id.nullable(),
  client_station_id: id.nullable(),
  at_client_station: z.boolean(),
  worker_count: nonNegativeInt,
  payable_seconds: nonNegativeInt,
  chain_stations: z.array(approvalPathStationSchema),
  path: z.array(approvalPathStepSchema),
  change_events: z.array(dailySheetChangeEventSchema),
  allowed_next: z.array(approvalStationRowSchema),
  route_options: z.array(approvalRouteOptionSchema),
  dual_progress: z.strictObject({ required: nonNegativeInt, received: nonNegativeInt }).nullable(),
  latest_rejection: z.strictObject({
    reason_code_id: id,
    reason_ar: z.string().min(1),
    note: z.string().nullable(),
    at: instantString,
  }).nullable(),
})
export type ClientPortalSheet = z.infer<typeof clientPortalSheetSchema>

/** Both sheet responses share this shape (spec §2.10). `station_id` is the CLIENT
 *  station this rep/admin acts at within the resolved chain — the id `.act`/`.batch`
 *  target, so C-1/C-2 never have to resolve it client-side. */
export const clientSheetResponseSchema = z.strictObject({
  sheets: z.array(clientPortalSheetSchema),
  rows: z.array(clientSheetRowSchema),
  /** Every worker row of the selected day/period. */
  total_row_count: nonNegativeInt,
  /** Sheets currently at a client_rep station in this date range. */
  pending_count: nonNegativeInt,
  /** Flagged sheets among pending_count. */
  flagged_count: nonNegativeInt,
  batch_options: z.array(z.strictObject({
    station_id: id,
    pending_count: nonNegativeInt,
    flagged_count: nonNegativeInt,
    expected_count: nonNegativeInt,
    view_receipt_id: id.nullable(),
  })),
  /** Convenience station for the current client-station queue; sheet.current_station_id
   *  is authoritative when a period spans chain versions. */
  station_id: id.nullable(),
  view_receipt_id: id.nullable(),
})
export type ClientSheetResponse = z.infer<typeof clientSheetResponseSchema>

/** Fixed workflow reason catalogue read for external approvers. */
export const clientWorkflowReasonsResponseSchema = z.strictObject({
  rows: z.array(z.strictObject({ id, name_ar: z.string().min(1), requires_note: z.boolean() })),
})
export type ClientWorkflowReasonsResponse = z.infer<typeof clientWorkflowReasonsResponseSchema>

/**
 * `GET /portal/client/departments` (PD-473): the departments the SESSION may open a
 * sheet for — the rep's client's departments narrowed by the rep's own data scopes
 * (department, site or client kind). The server says which; the page never hard-codes
 * a site or filters a wider list itself.
 */
export const clientDepartmentRowSchema = z.strictObject({
  id,
  name_ar: z.string().min(1),
  site_id: id,
  site_name_ar: z.string().min(1),
  /** Whether a served department has a client_rep station in its effective chain. */
  client_approval_enabled: z.boolean(),
})
export type ClientDepartmentRow = z.infer<typeof clientDepartmentRowSchema>
export const clientDepartmentsQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type ClientDepartmentsQuery = z.infer<typeof clientDepartmentsQuerySchema>

export const clientDepartmentsResponseSchema = z.strictObject({
  rows: z.array(clientDepartmentRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type ClientDepartmentsResponse = z.infer<typeof clientDepartmentsResponseSchema>

/**
 * `GET /portal/me` (spec §2.10, S-1). `job_no` mirrors `PersonRow.job_no`'s own
 * nullable convention everywhere else in this package (PD-243) — never `''`.
 *
 * `contracts[].valid_from`/`valid_to` are this portal's own wire names for
 * `employment_contract.effective_from`/`effective_to` (`EmploymentContractRow`,
 * `identity.ts`) — S-1 is a summary view, not `identity.ts`'s column-for-column row,
 * and the rest of this package's wire convention for a date range is `valid_from`/
 * `valid_to` (`validitySchema`, `common.ts`); the service maps the two at the read.
 */
export const meResponseSchema = z.strictObject({
  person_id: id,
  display_name: z.string().min(1),
  job_no: z.string().nullable(),
  contracts: z.array(
    z.strictObject({
      id,
      site_id: id,
      department_id: id.nullable(),
      /** `EmploymentContractRow.attendance_type` (identity.ts) — the customer's own
       *  four words (شهري/شفتات/يوميات/مقطوع), not renamed for the portal. */
      attendance_type: z.enum(['شهري', 'شفتات', 'يوميات', 'مقطوع']),
      valid_from: dateString,
      valid_to: dateString.nullable(),
    }),
  ),
})
export type MeResponse = z.infer<typeof meResponseSchema>

/** `GET /portal/me/attendance?period=` (spec §2.10, §4). */
export const myAttendanceQuerySchema = z.strictObject({
  period: periodString,
})
export type MyAttendanceQuery = z.infer<typeof myAttendanceQuerySchema>

/**
 * One row of the employee's own T-1 grid, read-only (spec §2.10).
 *
 * PD-673 R1/D2: the same two facts the client row carries, plus the one only the
 * employee can act on. `segments` are the EFFECTIVE segments `payable_seconds` came
 * from (reused, never re-typed — see `clientSheetRowSchema`), and `day_status` is the
 * day-facts status, carried so the screen can say WHY a day carries no requirement
 * instead of rendering a zero the employee reads as a missed day. PD-673 R9/OD-6: an
 * `exempt` day is not a missing day — the employee has no hour requirement on it, so
 * the row must not render hours for it, and must not drop the row either.
 */
const myAttendanceRowSchema = z.strictObject({
  attendance_record_id: id,
  entry_date: dateString,
  payable_seconds: z.int().nonnegative(),
  /** PD-673 R9 — the day-facts status, resolved by the server (`day-facts.ts`'s own order). */
  day_status: z.enum(ATTENDANCE_DAY_STATUSES),
  /** PD-673 R1/D2 — the effective segments behind `payable_seconds`, in order. */
  segments: z.array(attendanceSegmentSchema),
  approval_reason: attendanceApprovalReasonSchema,
})

export const myAttendanceResponseSchema = z.strictObject({
  rows: z.array(myAttendanceRowSchema),
  total_row_count: nonNegativeInt,
})
export type MyAttendanceResponse = z.infer<typeof myAttendanceResponseSchema>

/** `GET /portal/me/advances` (spec §2.10, §4). Reuses phase 5's `advanceRowSchema`
 *  (payroll/rows.ts) unchanged — the scope predicate (`person_id = me`) is what makes
 *  this the caller's OWN advances, not a different row shape. */
export const myAdvancesQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type MyAdvancesQuery = z.infer<typeof myAdvancesQuerySchema>

export const myAdvancesResponseSchema = z.strictObject({
  rows: z.array(advanceRowSchema),
  total_row_count: nonNegativeInt,
  totals: z.strictObject({}),
})
export type MyAdvancesResponse = z.infer<typeof myAdvancesResponseSchema>

/** `GET /portal/me/leave-balances` (spec §2.10, §4). Adds the scoped type name
 *  needed by the worker's request picker; payroll's global type catalogue remains
 *  permission-gated and is not part of the employee portal. */
export const myLeaveBalancesQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
})
export type MyLeaveBalancesQuery = z.infer<typeof myLeaveBalancesQuerySchema>

export const myLeaveBalanceRowSchema = leaveBalanceRowSchema.extend({
  leave_type_name_ar: z.string().trim().min(1),
})
export type MyLeaveBalanceRow = z.infer<typeof myLeaveBalanceRowSchema>

export const myLeaveBalancesResponseSchema = z.strictObject({
  rows: z.array(myLeaveBalanceRowSchema),
  total_row_count: nonNegativeInt,
  totals: z.strictObject({}),
})
export type MyLeaveBalancesResponse = z.infer<typeof myLeaveBalancesResponseSchema>

/**
 * `POST /portal/me/leave-requests` (spec §2.10, §4). Phase 5's `createLeaveRequestSchema`
 * MINUS `person_id` — the server sets it from the session, never the body (a portal
 * caller naming somebody else's `person_id` would be requesting leave FOR them).
 *
 * Built from `.shape` rather than `.omit()`: `createLeaveRequestSchema` carries a
 * `superRefine` (`to_date` not before `from_date`), and zod v4 REFUSES `.omit()` on a
 * refined object schema ("cannot be used on object schemas containing refinements") —
 * confirmed against the installed zod (4.5.4), not assumed. `.shape` still reaches the
 * same field schemas (the actual `dateString`/`daysString`/`id` instances, reused, not
 * re-typed), so the fields stay one source of truth; only the two-line date check is
 * necessarily restated, since the wrapped refinement itself has no field to omit past.
 */
const { person_id: _leaveRequestPersonId, ...submitLeaveRequestFields } = createLeaveRequestSchema.shape
export const submitLeaveRequestSchema = z
  .strictObject(submitLeaveRequestFields)
  .superRefine((body, ctx) => {
    if (body.to_date < body.from_date) {
      ctx.addIssue({ code: 'custom', message: 'to_date must not precede from_date', path: ['to_date'] })
    }
  })
export type SubmitLeaveRequestInput = z.infer<typeof submitLeaveRequestSchema>

/** `POST /portal/me/advance-requests` (spec §2.10, §4). Phase 5's `createAdvanceSchema`
 *  MINUS `person_id`, same reasoning as `submitLeaveRequestSchema` above.
 *  `createAdvanceSchema` carries no refinement, so `.omit()` is plain here. */
export const submitAdvanceRequestSchema = createAdvanceSchema.omit({ person_id: true })
export type SubmitAdvanceRequestInput = z.infer<typeof submitAdvanceRequestSchema>
