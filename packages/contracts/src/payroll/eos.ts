import { z } from 'zod'
import { dateString, id, moneyString } from '../common.js'
import { eosAccrualRowSchema, netPayableString, ratioString } from './rows.js'

/**
 * `GET /eos/{person}?as_of=` and `POST /eos/{person}/terminate` (spec §4, §2.11, E-10).
 *
 * The figure is shown with its trace and with the template's parameters — which are
 * tagged `unconfirmed` (DD-6), because the customer's counsel has not signed the
 * statutory default. `hire_date` is NOT NULL, so an accrual can never silently be zero.
 */

export const eosQuerySchema = z.strictObject({ as_of: dateString })
export type EosQuery = z.infer<typeof eosQuerySchema>

/** The `eos` template's parameters as the screen shows them, with the `unconfirmed` badge. */
export const eosTemplateParametersSchema = z.strictObject({
  months_per_year: z.int(),
  year_basis: moneyString,
  enrolled_service_share: moneyString,
  wage_base: z.string(),
  accrue_after_ssc_enrolment: z.boolean(),
  /** DD-6: the statutory default is not yet confirmed by counsel. */
  unconfirmed: z.literal(true),
})
export type EosTemplateParameters = z.infer<typeof eosTemplateParametersSchema>

export const eosAccrualResponseSchema = z.strictObject({
  person_id: id,
  as_of: dateString,
  service_days: z.int().nonnegative(),
  service_years: ratioString,
  last_basic_wage: moneyString.nullable(),
  accrued: moneyString,
  template_code: z.string().min(1),
  template_parameters: eosTemplateParametersSchema,
  trace_id: id.nullable(),
  confirmed: z.boolean(),
})
export type EosAccrualResponse = z.infer<typeof eosAccrualResponseSchema>

/** `POST /eos/{person}/terminate` — the final-settlement preview (E-10). */
export const terminatePreviewSchema = z.strictObject({
  termination_date: dateString,
  reason_code_id: id.nullable().default(null),
  note: z.string().max(1000).nullable().default(null),
})
export type TerminatePreviewInput = z.infer<typeof terminatePreviewSchema>

export const terminatePreviewResponseSchema = z.strictObject({
  eos_accrual: eosAccrualRowSchema,
  settlement_preview: z.strictObject({
    gross: moneyString,
    deductions: moneyString,
    net: moneyString,
    net_payable: netPayableString,
  }),
})
export type TerminatePreviewResponse = z.infer<typeof terminatePreviewResponseSchema>
