import { z } from 'zod'
import { dateString, id, moneyString, periodString } from '../common.js'
import { ssAssessmentListTotalsSchema } from '../list-totals.js'
import { pageQuerySchema } from '../pagination.js'
import { ssCoverageBasis, ssPotWarning } from './enums.js'
import { incomeTaxBracketRowSchema, ratioString, ssAssessmentRowSchema, ssWageBoundRowSchema } from './rows.js'

/**
 * Social security and income tax admin (spec §4, §2.9–§2.10, P-8):
 * assessments, the pot override, acknowledging a warning (which REQUIRES a reason),
 * the effective-dated wage bounds and the tax-bracket table.
 */

/** `GET /ss-assessments?period=&site=&warning=`. */
export const ssAssessmentsQuerySchema = z.strictObject({
  period: periodString,
  site: id.optional(),
  warning: ssPotWarning.optional(),
  ...pageQuerySchema.shape,
})
export type SsAssessmentsQuery = z.infer<typeof ssAssessmentsQuerySchema>

export const ssAssessmentsResponseSchema = z.strictObject({
  rows: z.array(ssAssessmentRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: ssAssessmentListTotalsSchema,
})
export type SsAssessmentsResponse = z.infer<typeof ssAssessmentsResponseSchema>

/** `POST /ss-assessments/{person}/{month}/override`. */
export const overrideSsAssessmentSchema = z.strictObject({
  pot: moneyString.nullable().default(null),
  coverage_basis: ssCoverageBasis.optional(),
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type OverrideSsAssessmentInput = z.infer<typeof overrideSsAssessmentSchema>

/** `POST /ss-assessments/{person}/{month}/acknowledge-warning` — a reason is mandatory. */
export const acknowledgeSsWarningSchema = z.strictObject({
  reason_code_id: id,
  note: z.string().max(1000).nullable().default(null),
})
export type AcknowledgeSsWarningInput = z.infer<typeof acknowledgeSsWarningSchema>

/** `GET /ss-wage-bounds`. */
export const ssWageBoundsQuerySchema = z.strictObject({
  as_of: dateString.optional(),
  ...pageQuerySchema.shape,
})
export type SsWageBoundsQuery = z.infer<typeof ssWageBoundsQuerySchema>

export const ssWageBoundsResponseSchema = z.strictObject({
  rows: z.array(ssWageBoundRowSchema),
  total_row_count: z.int().nonnegative(),
  totals: z.strictObject({}),
})
export type SsWageBoundsResponse = z.infer<typeof ssWageBoundsResponseSchema>

/** `PUT /ss-wage-bounds` — admin, sensitive; `confirmed` marks the owner's sign-off. */
export const putSsWageBoundSchema = z.strictObject({
  valid_from: dateString,
  valid_to: dateString.nullable().default(null),
  ceiling: moneyString,
  floor: moneyString.nullable().default(null),
  employee_rate: ratioString,
  employer_rate: ratioString,
  source: z.string().min(1),
  confirmed: z.boolean().default(false),
})
export type PutSsWageBoundInput = z.infer<typeof putSsWageBoundSchema>

/** `GET /tax-brackets?as_of=`. */
export const taxBracketsQuerySchema = z.strictObject({
  as_of: dateString,
  ...pageQuerySchema.shape,
})
export type TaxBracketsQuery = z.infer<typeof taxBracketsQuerySchema>

export const taxBracketsResponseSchema = z.strictObject({
  rows: z.array(incomeTaxBracketRowSchema),
  total_row_count: z.int().nonnegative(),
  confirmed: z.boolean(),
  totals: z.strictObject({}),
})
export type TaxBracketsResponse = z.infer<typeof taxBracketsResponseSchema>

/** One bracket in a save payload. */
export const taxBracketInputSchema = z.strictObject({
  sequence: z.int().positive(),
  lower: moneyString,
  upper: moneyString.nullable().default(null),
  rate: ratioString,
  annual_exemption: moneyString.default('0.0000'),
})
export type TaxBracketInput = z.infer<typeof taxBracketInputSchema>

/** `PUT /tax-brackets` — admin, sensitive; the `confirmed` flag rides the row. */
export const putTaxBracketsSchema = z.strictObject({
  valid_from: dateString,
  valid_to: dateString.nullable().default(null),
  brackets: z.array(taxBracketInputSchema).min(1),
  source: z.string().min(1),
  confirmed: z.boolean().default(false),
})
export type PutTaxBracketsInput = z.infer<typeof putTaxBracketsSchema>
