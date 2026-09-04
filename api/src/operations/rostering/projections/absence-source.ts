/**
 * `AbsenceSource` — re-export and adapter only.
 *
 * The interface and `NoAbsences` (phase 2's honest no-op) already exist in
 * `operations/rostering/index.ts`, which is the module's one public seam
 * (index.ts's own header: "the orchestrator writes the contracts... phases 3, 6 and 5" —
 * `AbsenceSource` is the seam to phase 3). This file only adapts it to what
 * `refresh.ts`'s `RefreshScope.absenceReductionSeconds` needs: a flat
 * `{ "<employment_contract_id>:<period>": seconds }` map (P3-T00c), built without one
 * query per pair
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
 * THE KEY IS `<employment_contract_id>:<period>` (P3-T00c, migration 0297).
 *
 * It was the contract id alone, and the walk emits one row per (contract, **period**,
 * face): a two-period refresh carrying June's eight hours took eight hours off July as
 * well. Nothing was wrong while `NoAbsences` returned zero for everyone, which is precisely
 * why it survived a phase — every landed assertion passed whichever way the key was shaped.
 * Built here, and only here, so the map a caller hands to `refreshProjection` and the key
 * 0297's SQL looks up cannot be built two different ways.
 */
export function absenceReductionKey(employmentContractId: string, period: string): string {
  return `${employmentContractId}:${period}`
}

/** Splits a key back into its two halves, for the guard's error message and for readers. */
export function parseAbsenceReductionKey(
  key: string,
): { employmentContractId: string; period: string } | null {
  const at = key.lastIndexOf(':')
  if (at <= 0 || at === key.length - 1) return null
  return { employmentContractId: key.slice(0, at), period: key.slice(at + 1) }
}

/**
 * `{ "<contract>:<period>": seconds }` over every (contract, period) in the scope.
 *
 * FR-ROS-4 / case E10: 168 → 160 around the Eid block. Phase 2's only source is
 * `NoAbsences`, which returns `Hours.zero()` for everyone — this still calls it per
 * (contract, period) rather than skipping the call, so the seam is exercised end to end and
 * a future real source is called exactly the way `refresh.ts` will call it.
 *
 * PERIODS, PLURAL, and that is the second half of carried-forward item 21. The old
 * signature took ONE period and returned a map with no period in it, so `drainRefreshQueue`
 * — which passes several — had no way to populate it correctly and populated nothing at
 * all. A real source wired into the drain path would have hit that on its first day.
 */
export async function absenceReductionsFor(
  source: AbsenceSource,
  contractIds: readonly string[],
  periods: readonly string[],
): Promise<Record<string, number>> {
  const pairs = contractIds.flatMap((contractId) =>
    periods.map((period) => [contractId, period] as const),
  )
  const entries = await Promise.all(
    pairs.map(async ([employmentContractId, period]): Promise<[string, number]> => {
      const reduction: Hours = await source.phAdjacentReduction(employmentContractId, period)
      return [absenceReductionKey(employmentContractId, period), reduction.seconds]
    }),
  )
  return Object.fromEntries(entries)
}
