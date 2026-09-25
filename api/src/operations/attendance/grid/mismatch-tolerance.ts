import { NoRuleResolves, gracePolicyParameters, type AttendanceType, type TargetingSubject } from '@tajwal/contracts'
import { createResolver } from '../../../kernel/rules/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { legalEntityCodeById } from '../records/records-support.js'

/**
 * PD-544 — the §2.13/§2.17 band per contract-month, resolved through `grace_policy`'s
 * `roster_mismatch_tolerance_hours` exactly the way `payable.service.ts` resolves the same
 * kind for a record: ONE subject per contract carrying every contract-grain fact, so the
 * system rule set's entity default, a site profile (A-11) or a department rule (A-10)
 * answers — most specific first, the resolver's own order. `tags: []` is the same known
 * narrowing `payable.service.ts` records.
 *
 * `NoRuleResolves` and a switched-off rule both fall back to the template's own default
 * (`cleaning/parameters.ts`'s PD-234/F9 reading): a missing rule layer must not turn the
 * detector off or flag everything.
 */
export type MismatchToleranceSubject = {
  employment_contract_id: string
  person_id: string
  site_id: string
  department_id: string | null
  job_title_id: string | null
  grade_id: string | null
  contract_type_id: string | null
  attendance_type: AttendanceType
}

export function defaultMismatchToleranceSeconds(): number {
  return gracePolicyParameters.parse({}).roster_mismatch_tolerance_hours * 3600
}

/**
 * Contract id → band in integer seconds, resolved as of `onDate` (the period's last day:
 * the rule set that governs the month's end is the one that judges the month).
 */
export async function resolveMismatchTolerances(
  legalEntityId: string,
  contracts: readonly MismatchToleranceSubject[],
  onDate: string,
): Promise<Map<string, number>> {
  const bands = new Map<string, number>()
  if (contracts.length === 0) return bands
  const legalEntityCode = await legalEntityCodeById(appPool(), legalEntityId)
  const resolver = createResolver()
  const fallback = defaultMismatchToleranceSeconds()

  for (const contract of contracts) {
    // `?? undefined`, never `?? null` — the same PD-22 reason `payable.service.ts` gives.
    const subject: TargetingSubject = {
      legal_entity: legalEntityCode,
      site: contract.site_id,
      department: contract.department_id ?? undefined,
      job_title: contract.job_title_id ?? undefined,
      grade: contract.grade_id ?? undefined,
      contract_type: contract.contract_type_id ?? undefined,
      attendance_type: contract.attendance_type,
      person_id: contract.person_id,
      tags: [],
      date: onDate,
    }
    bands.set(contract.employment_contract_id, await resolveBand(resolver, subject, onDate, fallback))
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
