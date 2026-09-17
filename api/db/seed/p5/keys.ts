import { seedId } from '../ids.js'

/**
 * The deterministic ids of every phase-5 seed row, keyed by the row's own code/sequence —
 * so a fixture or a spec references the SAME row the seed wrote without a query
 * (`leaveTypeId('SICK')`, `taxBracketId(3)`, …). Same rule as `p1/keys.ts` and
 * `p3/keys.ts`: a `(namespace, key)` pair always hashes to the same 26-char id, so
 * `pnpm db:seed` twice leaves identical ids and a spec's bookmark survives a re-seed.
 */

/** `leave_type.id` by its `code` (`ANNUAL`, `SICK`, `BEREAVEMENT`, `UNPAID`). */
export const leaveTypeId = (code: string): string => seedId('leave_type', code)

/** `ss_wage_bound.id` by a human label for the row's window (`2025`, `2026`). */
export const ssWageBoundId = (key: string): string => seedId('ss_wage_bound', key)

/** `income_tax_bracket.id` by `(valid_from, sequence)` — the table's own unique key. */
export const taxBracketId = (validFrom: string, sequence: number): string =>
  seedId('income_tax_bracket', `${validFrom}:${sequence}`)

/** `taxable_base_definition.id` by its `valid_from`. */
export const taxableBaseDefinitionId = (validFrom: string): string =>
  seedId('taxable_base_definition', validFrom)

/** `reason_code.id` by its `code`, within the `payroll` domain. */
export const payrollReasonCodeId = (code: string): string =>
  seedId('reason_code', `payroll:${code}`)
