import { z } from 'zod'
import { dateString } from '../common.js'
import { negativeNetPolicy } from './enums.js'

/**
 * `GET/PUT /payroll/settings` (spec §4, §1.8, PD-353).
 *
 * `ot_authorization_gate_from` is read from and written to `legal_entity`
 * (migration 0303, PD-13) — it lives on this payload because it is a payroll gate, but
 * it is NOT a `payroll_setting` column. NULL = the gate is always on; a period ending
 * before the date is exempt (third meeting §5.1).
 */

export const payrollSettingsSchema = z.strictObject({
  legal_entity_id: z.string().min(1),
  ot_authorization_gate_from: dateString.nullable(),
  advance_recovery_detect_after_periods: z.int().positive(),
  close_target_day: z.int().min(1).max(28),
  negative_net_policy: negativeNetPolicy,
})
export type PayrollSettings = z.infer<typeof payrollSettingsSchema>

/** `PUT /payroll/settings` — a partial update of the four (`legal_entity_id` is the path). */
export const updatePayrollSettingsSchema = z.strictObject({
  ot_authorization_gate_from: dateString.nullable().optional(),
  advance_recovery_detect_after_periods: z.int().positive().optional(),
  close_target_day: z.int().min(1).max(28).optional(),
  negative_net_policy: negativeNetPolicy.optional(),
})
export type UpdatePayrollSettingsInput = z.infer<typeof updatePayrollSettingsSchema>
