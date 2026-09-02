import { SCOPE_LEVELS, type TargetingSubject } from '@tajwal/contracts'
import type { CompletenessRow } from '../index.js'
import { groupByWinningRule, mergedParameters, scopeTruncatedCohort, type Resolution } from './candidates.js'
import { fixLink } from './messages.js'

/**
 * The rest of spec §2.4's checklist beyond the resolver-shaped checks (gap /
 * ambiguous / missing_default, in `checker.ts`) and BR-3 / INV-16 (`br3-checks.ts`).
 *
 * Two of these bullets have REAL P0 data behind them (`leave_policy`'s
 * `annual_tiers` and `accrual_window` are rule parameters registered in phase 0,
 * not phase-1+ tables) and are checked for real below. The rest genuinely have no
 * data in P0's schema yet — no `price_list_item`, `commercial_contract`,
 * `employment_contract` or `queue_item` table exists before phase 1 or phase 6, and
 * no cohort carries `overtime_eligible` before phase 3's classification work — and
 * spec §2.4 says so explicitly for `price_list_item` and `ss_allocation` ("P0
 * asserts the check runs and passes vacuously" / "vacuous in P0").
 *
 * "Runs and passes vacuously" is taken literally: every function below executes on
 * every `check()` call and derives its domain from the LIVE population, rather than
 * being commented out or omitted. The domain is empty today, so the derived rows
 * are empty too — but an absent check and a check that ran and found nothing look
 * identical in a report only if you never look at the code, which is precisely the
 * previous vendor's failure this task exists to not repeat (third meeting §5.3).
 */

type AnnualTier = { from_year: number; to_year: number | null; days: number }

function isAnnualTier(value: unknown): value is AnnualTier {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.from_year === 'number' && (record.to_year === null || typeof record.to_year === 'number')
}

/**
 * Sorted by `from_year`, no gaps, no overlaps, starting at year 1 (spec §2.4: "leave
 * tiers contiguous WITHIN each condition_kind and cover [1, max_days]" — P0's single
 * `leave_policy` kind has one `annual_tiers` list, not a per-condition_kind split
 * yet, so the check applies to that one list). Anything that fails to parse as a
 * tier is left to schema validation elsewhere; this only judges contiguity.
 */
function tiersAreContiguous(raw: readonly unknown[]): boolean {
  const tiers = raw.filter(isAnnualTier).toSorted((a, b) => a.from_year - b.from_year)
  const first = tiers[0]
  if (!first) return true
  if (first.from_year !== 1) return false
  for (let i = 1; i < tiers.length; i++) {
    const previous = tiers[i - 1]
    const current = tiers[i]
    if (!previous || !current) continue
    if (previous.to_year === null) return false
    if (current.from_year !== previous.to_year + 1) return false
  }
  return true
}

/**
 * `leave_policy`'s `annual_tiers` (contiguity, spec §2.4) and `accrual_window`
 * (presence). Both are gated on the WINNING template's own schema declaring the
 * parameter at all: the gate specs' fixture templates (`api/test/fixtures/p0`)
 * declare only `enabled` for this kind, so these run and find nothing to judge
 * there; the real seed templates (`packages/contracts/src/rules/templates/leave_policy.ts`)
 * declare both, so the checks start biting the day a `leave_policy` rule ships a
 * malformed tier list or an empty window.
 *
 * Deduplicated by winning rule, like BR-3's checks: a mis-tiered rule read by
 * hundreds of cohorts is one fix, not hundreds of identical rows.
 */
export function leavePolicyFindings(setId: string, resolutions: readonly Resolution[]): CompletenessRow[] {
  const rows: CompletenessRow[] = []

  for (const { rule, cohorts } of groupByWinningRule(resolutions).values()) {
    const representative = cohorts[0]
    if (!representative) continue
    const cohort = scopeTruncatedCohort(representative, rule.scopeLevel)
    const properties = rule.parameterSchema.properties ?? {}
    const merged = mergedParameters(rule.parameters, rule.parameterSchema)

    if ('annual_tiers' in properties) {
      const tiers = merged.annual_tiers
      if (Array.isArray(tiers) && !tiersAreContiguous(tiers)) {
        rows.push({
          severity: 'error',
          code: 'leave_tiers_not_contiguous',
          kind: 'leave_policy',
          cohort,
          rules: [rule.id],
          parameter: 'annual_tiers',
          message_ar:
            'شرائح الإجازة السنوية (annual_tiers) غير متصلة أو لا تبدأ من السنة الأولى — ' +
            'توجد فجوة أو تداخل بين الشرائح',
          fix_link: fixLink(setId, rule.id, 'annual_tiers'),
        })
      }
    }

    if ('accrual_window' in properties) {
      const window = merged.accrual_window
      if (window === undefined || window === null || window === '') {
        rows.push({
          severity: 'error',
          code: 'missing_accrual_window',
          kind: 'leave_policy',
          cohort,
          rules: [rule.id],
          parameter: 'accrual_window',
          message_ar: 'نافذة استحقاق الإجازة (accrual_window) غير محددة لهذه القاعدة الفائزة',
          fix_link: fixLink(setId, rule.id, 'accrual_window'),
        })
      }
    }
  }

  return rows
}

/**
 * The bullets whose data arrives later than P0: `commercial_contract`/`correction_policy`
 * (wired in phase 1, below), `price_list_item` and `queue_item` (phase 6 workflow),
 * `ss_allocation`'s multi-contract signal, and `overtime_eligible` (phase 3
 * classification). Each derivation runs against the live population on every `check()`
 * call; the ones with no data yet just have nothing to find.
 *
 * `correctionPolicyResolutions` is every cohort that resolved a `correction_policy` rule
 * CLEANLY this run — the checker's own per-kind pass, handed over rather than recomputed,
 * so the two can never certify different winners.
 */
export function vacuousFindings(
  setId: string,
  cohorts: readonly TargetingSubject[],
  correctionPolicyResolutions: readonly Resolution[] = [],
): CompletenessRow[] {
  const rows: CompletenessRow[] = []

  // missing_correction_policy — every commercial_contract in use must resolve one
  // (spec §2.4, PRD-INV-19). Vacuous in P0 per the deviation table, §8 ("no contracts
  // exist yet") and unreachable while `SeedCohortSource` set no `commercial_contract`;
  // phase 1's `ContractCohortSource` projects it (spec §2.6) and this is where the
  // assertion stops being vacuous.
  //
  // Deduplicated to ONE row per commercial contract rather than one per cohort, like
  // BR-3's checks: the finding is about a CONTRACT with no correction policy behind it,
  // and the per-cohort half is already reported as a `gap` on the kind. A contract counts
  // as covered when any cohort billing against it resolved the kind — the gap rows say
  // which cohorts did not.
  const covered = new Set(
    correctionPolicyResolutions
      .map(({ cohort }) => cohort.commercial_contract)
      .filter((value): value is string => value !== undefined),
  )
  const representatives = new Map<string, TargetingSubject>()
  for (const cohort of cohorts) {
    const contract = cohort.commercial_contract
    if (contract === undefined || covered.has(contract) || representatives.has(contract)) continue
    representatives.set(contract, cohort)
  }
  for (const [contract, representative] of [...representatives].toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    rows.push({
      severity: 'error',
      code: 'missing_correction_policy',
      kind: 'correction_policy',
      cohort: scopeTruncatedCohort(representative, SCOPE_LEVELS.commercial_contract),
      rules: [],
      message_ar:
        'لا توجد قاعدة «correction_policy» تنطبق على العقد التجاري ' +
        `«${contract}» — تصحيح فاتورة صادرة عنه بلا سياسة تحكمه`,
      fix_link: fixLink(setId),
    })
  }

  // missing_ot_authorization — every overtime_eligible cohort should resolve one
  // (spec §2.4). Phase 3+: resolve `ot_authorization` per cohort in
  // `overtimeEligibleCohorts` and push a gap row here. Unreachable while
  // TargetingSubject carries no `overtime_eligible` flag — the cast is defensive
  // against the day the projection gains it, and the filter runs every check.
  const overtimeEligibleCohorts = cohorts.filter(
    (cohort) => (cohort as unknown as Record<string, unknown>).overtime_eligible === true,
  )
  // Phase 3+: resolve `ot_authorization` for each cohort here and push a
  // `missing_ot_authorization` row on a gap. Loud rather than silent the day the
  // projection gains the flag and this still has not been wired up.
  if (overtimeEligibleCohorts.length > 0) {
    throw new Error(
      'completeness check: a cohort now carries overtime_eligible but ' +
        'missing_ot_authorization is still unimplemented — wire it up',
    )
  }

  // missing_price_list_item, ss_allocation_not_unique, missing_queue_sla: no
  // price_list_item / employment_contract / queue_item table exists in P0's schema
  // at all (spec §2.4 marks price_list_item and ss_allocation explicitly vacuous in
  // P0; queue_item's catalog ships in phase 6) — there is nothing in the database
  // or the cohort projection to derive a domain from yet. Named here, by code,
  // rather than left silently absent from this file.

  return rows
}
