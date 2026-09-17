import { appPool } from '../../../src/platform/db/pool.js'
import { taxBracketId, taxableBaseDefinitionId } from './keys.js'

/**
 * `income_tax_bracket` and `taxable_base_definition` for the default legal entity
 * (phase-5 spec §1.6, §2.10, §6.1; DD-5, PD-360).
 *
 * PD-360 moved the brackets OFF the `income_tax` rule parameter and ONTO this
 * effective-dated table (the v2 template's `bracket_source = 'table'`). The old
 * `rule-parameters.ts` constant was deleted rather than moved-in-place; the equivalent
 * (sequence, lower, upper, rate) data lives here as `JORDAN_2026_INCOME_TAX_BRACKETS`, so
 * the value has exactly one owner.
 *
 * The six bands are the public Jordan 2026 schedule (5 % to 5,000; 10/15/20 % on the next
 * three 5,000 bands; 25 % to 1,000,000; 30 % above), plus the 9,000 JOD personal exemption
 * that the v1 rule comment named as missing (`annual_exemption`), carried on every row.
 * `source` names the public summary and `confirmed = false` because DD-5 says the
 * customer's accountant confirms it, not a public guide.
 *
 * `taxable_base_definition` lists every earning line type except `ss_employer_display`,
 * `transfer_out`, and the deduction lines the base must not include
 * (`advance_repayment`, `penalty`, `ss_employee`, `income_tax`, `eos_accrual`,
 * `difference_negative`). It is spelled out explicitly — a base definition is a contract
 * with the tax authority, not a computed default.
 *
 * Idempotent: deterministic ids + `ON CONFLICT (id) DO NOTHING`.
 */

export const INCOME_TAX_VALID_FROM = '2026-01-01'
export const INCOME_TAX_ANNUAL_EXEMPTION = '9000.0000'
export const INCOME_TAX_SOURCE = 'public tax-guide summary, Jordan 2026 (DD-5)'

/** `(sequence, lower, upper, rate)` — Jordan's 2026 statutory ladder (DD-5). */
export const JORDAN_2026_INCOME_TAX_BRACKETS: ReadonlyArray<{
  sequence: number
  lower: string
  upper: string | null
  rate: string
}> = [
  { sequence: 1, lower: '0.0000', upper: '5000.0000', rate: '0.050000' },
  { sequence: 2, lower: '5000.0000', upper: '10000.0000', rate: '0.100000' },
  { sequence: 3, lower: '10000.0000', upper: '15000.0000', rate: '0.150000' },
  { sequence: 4, lower: '15000.0000', upper: '20000.0000', rate: '0.200000' },
  { sequence: 5, lower: '20000.0000', upper: '1000000.0000', rate: '0.250000' },
  { sequence: 6, lower: '1000000.0000', upper: null, rate: '0.300000' },
]

/**
 * The line types that enter the taxable base: every earning line of
 * `PAYSLIP_LINE_TYPES`, minus the employer display, the transfer out, and the six
 * deduction lines.
 */
export const TAXABLE_BASE_LINE_TYPES: readonly string[] = [
  'basic',
  'rest_entitlement',
  'holiday_allowance',
  'overtime',
  'rest_day_work',
  'holiday_work',
  'allowance_general',
  'allowance_personal',
  'allowance_purpose',
  'bonus',
  'leave_pay',
  'difference_positive',
  'settlement_component',
  'transfer_in',
]

export async function loadTaxBrackets(): Promise<void> {
  const pool = appPool()
  for (const bracket of JORDAN_2026_INCOME_TAX_BRACKETS) {
    await pool.query(
      `INSERT INTO income_tax_bracket
         (id, legal_entity_id, valid_from, valid_to, sequence, lower, upper, rate,
          annual_exemption, source, confirmed)
       VALUES ($1, default_legal_entity_id(), $2::date, NULL, $3, $4::numeric, $5::numeric,
               $6::numeric, $7::numeric, $8, false)
       ON CONFLICT (id) DO NOTHING`,
      [
        taxBracketId(INCOME_TAX_VALID_FROM, bracket.sequence),
        INCOME_TAX_VALID_FROM,
        bracket.sequence,
        bracket.lower,
        bracket.upper,
        bracket.rate,
        INCOME_TAX_ANNUAL_EXEMPTION,
        INCOME_TAX_SOURCE,
      ],
    )
  }

  await pool.query(
    `INSERT INTO taxable_base_definition
       (id, legal_entity_id, line_types_included, valid_from, valid_to)
     VALUES ($1, default_legal_entity_id(), $2::text[], $3::date, NULL)
     ON CONFLICT (id) DO NOTHING`,
    [taxableBaseDefinitionId(INCOME_TAX_VALID_FROM), TAXABLE_BASE_LINE_TYPES, INCOME_TAX_VALID_FROM],
  )
}
