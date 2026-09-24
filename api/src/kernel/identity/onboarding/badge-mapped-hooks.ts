import type { BadgeReprocessOutcome } from '@tajwal/contracts'
import type { WriteContext } from '../../../platform/db/repository.js'
import { currentTx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'
import type { IdentifierCoverage } from './unresolved-badge.repository.js'

/**
 * The badge-mapped hook point: a new resolver identifier (`client_badge`/`biotime_id`) now
 * covers punches an import quarantined, and those punches should be re-resolved at once —
 * never left waiting for someone with `attendance.import.run` to re-run a whole batch on T-5.
 * The people who map badges (`hr`, `data_entry`) are exactly the people who cannot.
 *
 * WHY A REGISTRY. CONVENTIONS §1: `kernel/identity` never imports `operations/attendance`.
 * Identity owns the hook point; the attendance import module registers the one consumer at
 * boot (`onboarding-hooks.ts`'s shape).
 *
 * UNLIKE EVERY OTHER HOOK HERE, THIS ONE RUNS AFTER THE COMMIT, never on the mapping's own
 * transaction. The attendance pipeline reads through `appPool()` in places and fans out
 * over parallel workers (`runImportGroups`), so it cannot see — let alone share — an
 * uncommitted identifier. The mapping is the human decision and stands on its own; the
 * reprocess is a consequence of it, and a reprocess that fails leaves the punches exactly
 * where a manual re-run on T-5 can still pick them up (`batches_pending`).
 */
export type BadgeMappedEvent = {
  identifier: IdentifierCoverage
  /** The mapper — the actor of any queue ticket the reprocess closes. */
  actor: WriteContext
}

export const badgeMappedHooks = createHookRegistry<BadgeMappedEvent, BadgeReprocessOutcome>('badge_mapped')

/**
 * Runs the consumer (at most one is ever registered) AFTER the mapping committed, and never
 * lets its failure turn a committed mapping into an error: the answer is `null`, which the
 * screen reads as «not reprocessed — the batch still needs a manual re-run».
 */
export async function reprocessAfterBadgeMapped(event: BadgeMappedEvent): Promise<BadgeReprocessOutcome | null> {
  if (event.identifier.kind !== 'client_badge' && event.identifier.kind !== 'biotime_id') {
    return { punches_resolved: 0, batches_reprocessed: [], batches_pending: [] }
  }
  // Only a caller whose mapping transaction has already COMMITTED may reach here. Inside an
  // ambient transaction the pipeline's `appPool()` reads could not see the identifier, and a
  // later rollback would leave punches resolved to a badge that was never saved.
  if (currentTx()) {
    // eslint-disable-next-line no-console
    console.error(new Error('badge_mapped: reprocess called inside a transaction — skipped'))
    return null
  }
  try {
    const [outcome] = await badgeMappedHooks.run(event)
    return outcome ?? null
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(error)
    return null
  }
}
