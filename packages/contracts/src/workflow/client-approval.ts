import { z } from 'zod'
import { dateString, id, periodString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import { instantString } from '../attendance/enums.js'
import { clientApprovalState } from './enums.js'

/**
 * The parallel client-track item (spec §2.4, FR-WFL-4). `client_approval` (0601) column
 * for column, plus `GET /approvals/client/pending` (spec §2.6, §4) — the client-side
 * aging read the commercial owner and phase 7's invoice both use.
 */

const nonNegativeInt = z.int().nonnegative()

/** `client_approval` (0601), column for column. */
export const clientApprovalRowSchema = z.strictObject({
  id,
  legal_entity_id: id,
  attendance_record_id: id,
  station_id: id,
  /** NULL when the site's client has no live contract on `entry_date` (0601's own
   *  comment) — billing-linkage best-effort, never a reason to refuse the row. */
  commercial_contract_id: id.nullable(),
  state: clientApprovalState,
  required_approvals: z.int().min(1).max(2),
  opened_at: instantString,
  first_action_at: instantString.nullable(),
  completed_at: instantString.nullable(),
  reopened_count: nonNegativeInt,
  last_reason_code_id: id.nullable(),
  escalated_at: instantString.nullable(),
})
export type ClientApprovalRow = z.infer<typeof clientApprovalRowSchema>

/** `GET /approvals/client/pending?client_id=&period=` (spec §2.6, §4). */
export const clientPendingQuerySchema = z.strictObject({
  client_id: id,
  period: periodString,
  ...pageQuerySchema.shape,
})
export type ClientPendingQuery = z.infer<typeof clientPendingQuerySchema>

/** One aged pending item — the client-approval row plus what P-11/N-1 need to place
 *  and age it without a second round trip (spec §2.6). */
const clientPendingRowSchema = z.strictObject({
  ...clientApprovalRowSchema.shape,
  person_id: id,
  person_name_ar: z.string().optional(),
  entry_date: dateString,
  department_id: id,
  department_name_ar: z.string().nullable().optional(),
  /** Whole hours since `opened_at` — the same server-computed ageing PD-306/§2.6's
   *  reasoning applies everywhere a browser must not decide "how old". */
  age_hours: nonNegativeInt,
})

/** `GET /approvals/client/pending` response. `pending_person_days` and
 *  `oldest_age_hours` are what §2.6 says this phase returns; phase 7 prices them. */
export const clientPendingResponseSchema = z.strictObject({
  rows: z.array(clientPendingRowSchema),
  total_row_count: nonNegativeInt,
  pending_person_days: nonNegativeInt,
  oldest_age_hours: nonNegativeInt.nullable(),
  oldest_attendance_record_id: id.nullable(),
  totals: z.strictObject({}),
})
export type ClientPendingResponse = z.infer<typeof clientPendingResponseSchema>
