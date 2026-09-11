import type { ScopeContext } from '../../../kernel/iam/index.js'
import { owedBy } from '../not-implemented.js'

/**
 * P3-T33's contract-month detector. It is a job surface, not an HTTP read: the comparison
 * GET stays pure (PD-312), while this caller raises the open `roster_mismatch` items.
 */
export async function detectRosterMismatches(
  ctx: ScopeContext,
  period: string,
): Promise<void> {
  return owedBy('detectRosterMismatches', 'P3-T33', { ctx, period })
}
