import { loadLeaveTypes } from './leave-types.js'
import { loadPayrollReasonCodes } from './reason-codes.js'
import { loadSsWageBounds } from './ss-bounds.js'
import { loadTaxBrackets } from './tax-brackets.js'
import { loadWalk } from './walk.js'

/**
 * `pnpm db:seed`, phase-5 half — the payroll reference load (phase-5 spec §6.1).
 *
 * ORDER IS A DEPENDENCY ORDER:
 *   1. leave types + tiers + windows — `leave_type` is the FK every leave request and
 *      balance points at; nothing else in this half references it.
 *   2. ss wage bounds           — the effective-dated statutory bounds a run reads.
 *   3. tax brackets + base      — `income_tax_bracket` (PD-360) and the taxable-base
 *      definition.
 *   4. payroll reason codes     — the vocabulary the sensitive phase-5 actions demand.
 *
 * It runs LAST, after `seedPhase3()`: every table here carries `legal_entity_id` and the
 * default entity exists the moment migration 0003 has run, but keeping phase 5 at the tail
 * of the prefix preserves the phase-1→2→3→5 dependency story and keeps
 * `seedThrough('p3')` unchanged.
 *
 * IDEMPOTENT, and deterministic: every id comes from `keys.ts` (a hash of the row's own
 * code/sequence), nothing calls `ulid()` and nothing reads the clock. `pnpm db:seed` twice
 * leaves identical rows with identical ids.
 */
export async function seedPhase5(options: { walk?: boolean } = {}): Promise<void> {
  await loadLeaveTypes()
  await loadSsWageBounds()
  await loadTaxBrackets()
  await loadPayrollReasonCodes()
  // P5-T30a: the manual-walk dev load. Runs LAST so it can read the reference tables and
  // phase 3's August month; idempotent under a second `pnpm db:seed` like every loader above.
  // PD-418: the walk layer drives the runtime; a caller that wants the derived seed alone
  // (the phase-3 idempotency gate) leaves it out.
  if (options.walk !== false) await loadWalk()
}

// Re-exported so a fixture or a spec references the same row the seed wrote
// (`leaveTypeId('SICK')`, `taxBracketId(...)`, `CORPUS_MANUAL_CELL_REASON`).
export {
  leaveTypeId,
  payrollReasonCodeId,
  ssWageBoundId,
  taxBracketId,
  taxableBaseDefinitionId,
} from './keys.js'
export { CORPUS_MANUAL_CELL_REASON } from './reason-codes.js'
export { loadLeaveTypes } from './leave-types.js'
export { loadSsWageBounds } from './ss-bounds.js'
export { loadTaxBrackets } from './tax-brackets.js'
export {
  INCOME_TAX_ANNUAL_EXEMPTION,
  INCOME_TAX_SOURCE,
  INCOME_TAX_VALID_FROM,
  JORDAN_2026_INCOME_TAX_BRACKETS,
  TAXABLE_BASE_LINE_TYPES,
} from './tax-brackets.js'
