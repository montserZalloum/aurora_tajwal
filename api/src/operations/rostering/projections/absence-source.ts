/**
 * `AbsenceSource` — re-export and adapter only.
 *
 * The interface and `NoAbsences` (phase 2's honest no-op) already exist in
 * `operations/rostering/index.ts`, which is the module's one public seam
 * (index.ts's own header: "the orchestrator writes the contracts... phases 3, 6 and 5" —
 * `AbsenceSource` is the seam to phase 3). This file only adapts it to what
 * `refresh.ts`'s `RefreshScope.absenceReductionSeconds` needs: a flat
 * `{ [employment_contract_id]: seconds }` map, built without one query per contract
 * because `NoAbsences.phAdjacentReduction()` does no I/O at all — it is a zero that SAYS SO
 * BY NAME (`source.name`), not a silent one, and phase 3's real source will need to batch
 * its own lookups, which is that phase's problem to solve, not this one's to anticipate.
 */
import type { Hours } from '@tajwal/contracts'
import type { AbsenceSource } from '../index.js'
import { NoAbsences } from '../index.js'

export type { AbsenceSource }
export { NoAbsences }

/**
 * `{ [employment_contract_id]: seconds }` for one period, from `source`.
 *
 * FR-ROS-4 / case E10: 168 → 160 around the Eid block. Phase 2's only source is
 * `NoAbsences`, which returns `Hours.zero()` for everyone — this still calls it per
 * contract (rather than skipping the call) so the seam is exercised end to end, and so a
 * future real source is called exactly the way `refresh.ts` will call it.
 *
 * The map this returns is good for `period` and no other — pass it into a `RefreshScope`
 * whose `periods` names anything else and, once a real source makes it non-zero,
 * `refreshProjection` refuses the scope rather than apply it to a month it was never
 * computed for (P2-FIX-06).
 */
export async function absenceReductionsFor(
  source: AbsenceSource,
  contractIds: readonly string[],
  period: string,
): Promise<Record<string, number>> {
  const entries = await Promise.all(
    contractIds.map(async (employmentContractId): Promise<[string, number]> => {
      const reduction: Hours = await source.phAdjacentReduction(employmentContractId, period)
      return [employmentContractId, reduction.seconds]
    }),
  )
  return Object.fromEntries(entries)
}
