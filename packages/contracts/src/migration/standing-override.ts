import { z } from 'zod'
import { id, moneyString } from '../common.js'

const subjectRef = z.strictObject({
  person_id: id,
  employment_contract_id: id.optional(),
  migration: z.strictObject({ kind: z.enum(['personal_rate', 'ss_pot', 'hold', 'exempt', 'inflight', 'unexplained']) }),
})

export const standingOverrideMigrationRowSchema = z.strictObject({
  /** Optional source-side hints; the service resolves identity from job_number (R-16). */
  person_id: id.optional(),
  employment_contract_id: id.optional(),
  job_number: z.string().min(1),
  kind: z.enum(['personal_rate', 'ss_pot', 'hold', 'exempt', 'inflight', 'unexplained']),
  reason_code_id: id,
  computed_value: moneyString,
  applied_value: moneyString,
  money_effect: moneyString.nullable().optional(),
  source_ref: z.string().min(1),
  note: z.string().nullable(),
  subject_ref: subjectRef.optional(),
  rule_kind: z.enum(['rest_day_multiplier', 'ph_multiplier', 'ot_rule', 'holiday_allowance']).optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  follow_up: z.literal('identity.contract.amend').optional(),
})
export type StandingOverrideMigrationRow = z.infer<typeof standingOverrideMigrationRowSchema>

export const standingOverrideMigrationRequestSchema = z.strictObject({
  rows: z.array(standingOverrideMigrationRowSchema).min(1),
  /** Independent reason for the sensitive bulk migration action (R-14). */
  reason: z.string().min(3).max(1000).optional(),
})
export type StandingOverrideMigrationRequest = z.infer<typeof standingOverrideMigrationRequestSchema>

export const approveStandingOverrideMigrationRequestSchema = z.strictObject({
  reason: z.string().optional(),
})
export type ApproveStandingOverrideMigrationRequest = z.infer<typeof approveStandingOverrideMigrationRequestSchema>

export const standingOverrideMigrationFollowUpSchema = z.strictObject({
  source_ref: z.string().min(1),
  person_id: id,
  employment_contract_id: id,
  follow_up: z.literal('identity.contract.amend'),
})
export const standingOverrideMigrationResponseSchema = z.strictObject({
  migration_id: id,
  created: z.int().nonnegative(),
  unexplained: z.int().nonnegative(),
  follow_ups: z.array(standingOverrideMigrationFollowUpSchema),
})
export type StandingOverrideMigrationResponse = z.infer<typeof standingOverrideMigrationResponseSchema>

export const approveStandingOverrideMigrationResponseSchema = z.strictObject({
  migration_id: id,
  approved: z.int().nonnegative(),
})
export type ApproveStandingOverrideMigrationResponse = z.infer<typeof approveStandingOverrideMigrationResponseSchema>
