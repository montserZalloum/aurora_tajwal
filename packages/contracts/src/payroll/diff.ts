import { z } from 'zod'
import { dateString, id, moneyString, nameAr } from '../common.js'
import { diffReason, payslipLineType } from './enums.js'

/**
 * `GET /payroll/runs/{a}/diff/{b}` (spec §4, §2.17). «أخاف حدا يعدل وما أعرف» — the
 * diff function is the answer to that sentence.
 *
 * One row per person per `line_type`; `reason` is the CLOSED `DIFF_REASONS` vocabulary
 * and `reason_ref` carries the ids the reason points at (rule ids, the override, the
 * attendance records, the transfer). `before`/`after` are null where the line exists in
 * only one version; `delta` is signed.
 */

/**
 * `reason_ref` — the evidence behind a reason. Each reason names its own keys
 * (`rule_set_change` → `rule_ids`, `override` → `override_id`, `reopened_day` →
 * `attendance_record_ids`, `transfer` → `transfer_id`); a reason with no id
 * (`settlement_component`, `input_change`) omits them. Deliberately open enough to hold
 * exactly the ids its reason names and no more.
 */
export const diffReasonRefSchema = z.strictObject({
  rule_ids: z.array(id).optional(),
  override_id: id.optional(),
  attendance_record_ids: z.array(id).optional(),
  transfer_id: id.optional(),
})
export type DiffReasonRef = z.infer<typeof diffReasonRefSchema>

export const payrollRunDiffRowSchema = z.strictObject({
  person_id: id,
  employment_contract_id: id,
  person_name_ar: nameAr.nullable().optional(),
  master_job_number: z.string().nullable().optional(),
  job_title_ar: nameAr.nullable().optional(),
  site_name_ar: nameAr.nullable().optional(),
  department_name_ar: nameAr.nullable().optional(),
  start_date: dateString.nullable().optional(),
  line_type: payslipLineType,
  before: moneyString.nullable(),
  after: moneyString.nullable(),
  delta: moneyString,
  reason: diffReason,
  reason_ref: diffReasonRefSchema,
})
export type PayrollRunDiffRow = z.infer<typeof payrollRunDiffRowSchema>

export const payrollRunDiffResponseSchema = z.strictObject({
  rows: z.array(payrollRunDiffRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({
    before: moneyString,
    after: moneyString,
    delta: moneyString,
  }),
})
export type PayrollRunDiffResponse = z.infer<typeof payrollRunDiffResponseSchema>
