import { NoRuleResolves, gracePolicyParameters, type TargetingSubject } from '@tajwal/contracts'
import { contractSubjects } from '../../../kernel/identity/index.js'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'

/**
 * PD-546 — the §2.13/§2.17 band per contract-month, resolved through `grace_policy`'s
 * `roster_mismatch_tolerance_hours` against the ONE runtime targeting subject
 * (`kernel/identity`'s `contractSubjects`, set-oriented: one statement for the page), so the
 * system rule set's entity default, a site profile (A-11) or a department rule (A-10)
 * answers — most specific first, the resolver's own order — exactly as it would for any
 * other resolution about that contract on that day.
 *
 * `NoRuleResolves` and a switched-off rule both fall back to the template's own default
 * (`cleaning/parameters.ts`'s PD-234/F9 reading): a missing rule layer must not turn the
 * detector off or flag everything.
 */
export function defaultMismatchToleranceSeconds(): number {
  return gracePolicyParameters.parse({}).roster_mismatch_tolerance_hours * 3600
}

/**
 * Contract id → band in integer seconds, resolved as of `onDate` (the period's last day:
 * the rule set that governs the month's end is the one that judges the month).
 */
export async function resolveMismatchTolerances(
  contractIds: readonly string[],
  onDate: string,
): Promise<Map<string, number>> {
  const bands = new Map<string, number>()
  if (contractIds.length === 0) return bands
  const subjects = await contractSubjects(
    appPool(),
    contractIds.map((employmentContractId) => ({ employmentContractId, date: onDate })),
  )
  const resolver = createResolver()
  const fallback = defaultMismatchToleranceSeconds()
  for (const [index, contractId] of contractIds.entries()) {
    const subject = subjects[index]
    bands.set(contractId, subject ? await resolveBand(resolver, subject, onDate, fallback) : fallback)
  }
  return bands
}

async function resolveBand(
  resolver: ReturnType<typeof createResolver>,
  subject: TargetingSubject,
  onDate: string,
  fallback: number,
): Promise<number> {
  try {
    const resolution = await resolver.resolve('grace_policy', subject, onDate)
    if (resolution.parameters.enabled === false) return fallback
    return gracePolicyParameters.parse(resolution.parameters).roster_mismatch_tolerance_hours * 3600
  } catch (error) {
    if (error instanceof NoRuleResolves) return fallback
    throw error
  }
}
