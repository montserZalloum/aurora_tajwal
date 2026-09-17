import { z } from 'zod'
import { templateEnabled, templateMoney } from './common.js'

/**
 * Income tax (spec §2.10, §3; DD-5, PD-360) — v2 (PD-358).
 *
 * v1 carried the brackets as a PARAMETER (`brackets`, default `[]`). PD-360 moves the
 * effective-dated brackets to the `income_tax_bracket` TABLE (spec §1.6, DD-5); the v1
 * parameter stays on v1 rows and is documented SUPERSEDED here — a v1 rule's stored
 * `brackets` still parses, but the run reads the table. The default stays `[]`, which
 * is the loud one: an empty set for a period halts the tax line into
 * `review_queue(tax_brackets_missing)` (spec §2.10).
 *
 * Phase 5 adds `applies` (the corpus profiles mark their population exempt with
 * `false`), `method` (`annualised_monthly` — the annualised base ÷ 12) and
 * `bracket_source` (`table`).
 */
export const incomeTaxParameters = z.strictObject({
  enabled: templateEnabled,
  /** SUPERSEDED by the `income_tax_bracket` table (PD-360); kept on v1 rows, default `[]`. */
  brackets: z
    .array(
      z.strictObject({
        up_to: templateMoney.nullable(),
        rate: templateMoney,
      }),
    )
    .default([]),
  /** DD-5/§2.10: `false` marks a population exempt in the corpus (recorded unconfirmed). */
  applies: z.boolean().default(true),
  /** §2.10: the taxable base is annualised then divided by 12 for a monthly period. */
  method: z.enum(['annualised_monthly']).default('annualised_monthly'),
  /** §2.10/PD-360: the brackets are read from the table. */
  bracket_source: z.enum(['table']).default('table'),
})
export type IncomeTaxParameters = z.infer<typeof incomeTaxParameters>
