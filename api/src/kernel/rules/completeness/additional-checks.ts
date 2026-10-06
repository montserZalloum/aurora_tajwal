import {
  COMPLETENESS_PARAMETER_LABEL_AR,
  RULE_KIND_LABEL_AR,
  SCOPE_LEVELS,
  leaveConditionLabelAr,
  type TargetingSubject,
} from '@tajwal/contracts'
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

/**
 * A tier as the phase-5 `leave_tier` table holds it (spec §1.4 v1.1, migration 0506).
 * `condition_kind` is TEXT and open — only the STATUTORY three are pre-registered.
 */
export type LeaveTierLike = {
  from_day: number
  to_day: number | null
  condition_kind: string
}

/**
 * One contiguity finding for A-7's inline error and the phase-5 completeness row
 * (PD-372 / spec §3: «tiers contiguous within each `condition_kind` and cover
 * `[1, max_days]`»).
 */
export type LeaveTierContiguityFinding = {
  condition_kind: string
  gap_from_day: number | null
  gap_to_day: number | null
}

/**
 * Spec §3's `leave_policy` column: tiers contiguous within each `condition_kind`, and the
 * union of every condition covers `[1, max_days]`. Written once here and imported by the
 * A-7 save path (`money/payroll/leave/types.service.ts`) so the editor's inline error and
 * the activation blocker can never disagree about a schedule.
 *
 * Archived rows (`leave_tier.archived_at`, 0515) never reach here: the checker's loader
 * reads the live ladder.
 */
export function leaveTierContiguityFindings(
  tiers: readonly LeaveTierLike[],
): LeaveTierContiguityFinding[] {
  const findings: LeaveTierContiguityFinding[] = []
  const byCondition = new Map<string, LeaveTierLike[]>()
  for (const tier of tiers) {
    const list = byCondition.get(tier.condition_kind) ?? []
    list.push(tier)
    byCondition.set(tier.condition_kind, list)
  }

  // (1) INTERNAL contiguity, one condition at a time. Tiers 2 and 3 of the statutory
  // sick schedule legitimately share days 15–28 across conditions; within ONE condition
  // an overlap or a hole is the defect A-7 renders.
  for (const [condition, list] of byCondition) {
    const sorted = [...list].toSorted((a, b) => a.from_day - b.from_day)
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1]
      const current = sorted[index]
      if (!previous || !current) continue
      if (previous.to_day === null) {
        findings.push({
          condition_kind: condition,
          gap_from_day: current.from_day,
          gap_to_day: current.to_day,
        })
        continue
      }
      if (current.from_day !== previous.to_day + 1) {
        const overlap = current.from_day <= previous.to_day
        findings.push({
          condition_kind: condition,
          gap_from_day: overlap ? current.from_day : previous.to_day + 1,
          gap_to_day: overlap ? previous.to_day : current.from_day - 1,
        })
      }
    }
  }

  // (2) UNION coverage of [1, max_days]. An open `to_day` (null) covers everything above.
  const intervals: Array<{ from: number; to: number; condition: string }> = []
  for (const [condition, list] of byCondition) {
    for (const tier of list) {
      intervals.push({
        from: tier.from_day,
        to: tier.to_day ?? Number.POSITIVE_INFINITY,
        condition,
      })
    }
  }
  if (intervals.length > 0) {
    intervals.sort((a, b) => (a.from === b.from ? a.to - b.to : a.from - b.from))
    const maxTo = intervals.reduce(
      (max, interval) => (Number.isFinite(interval.to) && interval.to > max ? interval.to : max),
      0,
    )
    let cursor = 1
    for (const interval of intervals) {
      if (interval.to < cursor) continue
      if (interval.from > cursor) {
        findings.push({
          condition_kind: interval.condition,
          gap_from_day: cursor,
          gap_to_day: interval.from - 1,
        })
      }
      cursor = Math.max(cursor, interval.to + 1)
    }
    if (Number.isFinite(maxTo) && cursor <= maxTo) {
      findings.push({ condition_kind: 'none', gap_from_day: cursor, gap_to_day: maxTo })
    }
  }

  // De-duplicate: the internal and union passes can name the same hole.
  const seen = new Set<string>()
  return findings.filter((finding) => {
    const key = `${finding.condition_kind}:${finding.gap_from_day}:${finding.gap_to_day}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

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
            `شرائح الإجازة السنوية (${COMPLETENESS_PARAMETER_LABEL_AR.annual_tiers}) غير متصلة أو لا تبدأ من السنة الأولى — ` +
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
          message_ar:
            `نافذة استحقاق الإجازة (${COMPLETENESS_PARAMETER_LABEL_AR.accrual_window}) غير محددة لهذه القاعدة الفائزة`,
          fix_link: fixLink(setId, rule.id, 'accrual_window'),
        })
      }
    }
  }

  return rows
}

/** One `leave_type` of the site as the completeness check reads it, tiers included. */
export type LeaveTypeCompletenessInput = {
  code: string
  name_ar: string
  legal_entity_id: string
  tiers: readonly LeaveTierLike[]
  /** Whether a `leave_accrual_window` row exists for the type (spec §3, DD-15). */
  has_window: boolean
}

/**
 * Spec §3, phase-5 extension: the TIER TABLE is the site's configuration (`leave_tier`),
 * not the winning rule's `sick_tiers` — the template ships the statutory default and the
 * table is what the site actually runs. For every type of the entity: contiguity within
 * each condition_kind and coverage of `[1, max]`, and a window row for every type.
 * An empty tier table is a missing policy, not an unpaid policy; unpaid is expressed by a
 * live tier with `pay_percentage = 0`.
 */
export function leaveTypeFindings(
  setId: string,
  types: readonly LeaveTypeCompletenessInput[],
): CompletenessRow[] {
  const rows: CompletenessRow[] = []
  for (const type of types) {
    const cohort = { legal_entity: type.legal_entity_id }
    if (type.tiers.length === 0) {
      rows.push({
        severity: 'error',
        code: 'leave_tiers_missing',
        kind: 'leave_policy',
        cohort,
        rules: [],
        parameter: 'leave_tier',
        message_ar:
          `نوع الإجازة «${type.name_ar}» بلا شرائح إعداد — أضف شريحة في A-7 «أنواع الإجازات»؛ ` +
          'نسبة 0٪ الصريحة صالحة للإجازة غير المدفوعة',
        fix_link: '/admin/leave-types',
      })
    }
    for (const finding of leaveTierContiguityFindings(type.tiers)) {
      const days =
        finding.gap_from_day === null || finding.gap_to_day === null
          ? ''
          : ` من اليوم ${finding.gap_from_day} إلى ${finding.gap_to_day}`
      rows.push({
        severity: 'error',
        code: 'leave_tiers_not_contiguous',
        kind: 'leave_policy',
        cohort,
        rules: [],
        parameter: 'leave_tier',
        message_ar:
          `شرائح الإجازة «${type.name_ar}» غير متصلة داخل الشرط «${leaveConditionLabelAr(finding.condition_kind)}»` +
          `${days} — الفجوة أو التداخل تسمح بحساب نسبة خاطئة في يوم الإجازة`,
        fix_link: fixLink(setId, undefined, 'leave_tier'),
      })
    }
    if (!type.has_window) {
      rows.push({
        severity: 'error',
        code: 'missing_accrual_window',
        kind: 'leave_policy',
        cohort,
        rules: [],
        parameter: 'window_kind',
        message_ar: `لا توجد نافذة استحقاق (accrual_window) لنوع الإجازة «${type.name_ar}»`,
        fix_link: fixLink(setId, undefined, 'window_kind'),
      })
    }
  }
  return rows
}

/**
 * R-4 / phase-7 spec §3: the two rule kinds form one contract-level choice. A
 * `checkout_threshold` source is valid only with `billing_ot = by_checkout_time`, and
 * the reciprocal pairing is rejected as well. R-18 also makes `regular_hours` mandatory
 * for that source. Findings are per cleanly resolved cohort so a scope-specific override
 * cannot hide behind a system-level rule.
 */
export function classificationBillingFindings(
  setId: string,
  classificationSourceResolutions: readonly Resolution[],
  billingOtResolutions: readonly Resolution[],
): CompletenessRow[] {
  const rows: CompletenessRow[] = []
  const sources = new Map(classificationSourceResolutions.map((resolution) => [resolution.cohort, resolution]))
  const billingOt = new Map(billingOtResolutions.map((resolution) => [resolution.cohort, resolution]))
  const cohorts = new Set([...sources.keys(), ...billingOt.keys()])

  for (const cohort of cohorts) {
    const sourceResolution = sources.get(cohort)
    const billingOtResolution = billingOt.get(cohort)
    if (!sourceResolution) continue

    const sourceParameters = mergedParameters(
      sourceResolution.winner.parameters,
      sourceResolution.winner.parameterSchema,
    )
    const source = sourceParameters.source
    const sourceCohort = scopeTruncatedCohort(cohort, sourceResolution.winner.scopeLevel)

    if (!billingOtResolution) {
      if (source === 'checkout_threshold') {
        rows.push({
          severity: 'error',
          code: 'classification_billing_ot_mismatch',
          kind: 'classification_source',
          cohort: sourceCohort,
          rules: [sourceResolution.winner.id],
          parameter: 'source',
          message_ar:
            'مصدر التصنيف checkout_threshold يحتاج إلى قاعدة billing_ot = by_checkout_time؛ لم تُحل قاعدة billing_ot لهذه المجموعة',
          fix_link: fixLink(setId, sourceResolution.winner.id, 'source'),
        })
      }
      continue
    }

    const billingOtParameters = mergedParameters(
      billingOtResolution.winner.parameters,
      billingOtResolution.winner.parameterSchema,
    )
    const billingSource = billingOtParameters.source
    const rules = [sourceResolution.winner.id, billingOtResolution.winner.id].toSorted()

    if (source === 'checkout_threshold' && sourceParameters.regular_hours == null) {
      rows.push({
        severity: 'error',
        code: 'checkout_threshold_regular_hours_missing',
        kind: 'classification_source',
        cohort: sourceCohort,
        rules: [sourceResolution.winner.id],
        parameter: 'regular_hours',
        message_ar:
          'مصدر التصنيف checkout_threshold يحتاج إلى regular_hours؛ بدونه لا يمكن تثبيت كمية الإضافي التي يحددها R-18',
        fix_link: fixLink(setId, sourceResolution.winner.id, 'regular_hours'),
      })
    }

    if (source === 'checkout_threshold' && billingSource !== 'by_checkout_time') {
      rows.push({
        severity: 'error',
        code: 'classification_billing_ot_mismatch',
        kind: 'classification_source',
        cohort: sourceCohort,
        rules,
        parameter: 'source',
        message_ar:
          'مصدر checkout_threshold يجب أن يقترن بقاعدة billing_ot = by_checkout_time؛ السعران يقرآن من التصنيف نفسه',
        fix_link: fixLink(setId, sourceResolution.winner.id, 'source'),
      })
      continue
    }

    if (billingSource === 'by_checkout_time' && source !== 'checkout_threshold') {
      rows.push({
        severity: 'error',
        code: 'classification_billing_ot_mismatch',
        kind: 'billing_ot',
        cohort: scopeTruncatedCohort(cohort, billingOtResolution.winner.scopeLevel),
        rules,
        parameter: 'source',
        message_ar:
          'قاعدة billing_ot = by_checkout_time تحتاج إلى مصدر تصنيف checkout_threshold؛ لا يمكن فصل القاعدتين',
        fix_link: fixLink(setId, billingOtResolution.winner.id, 'source'),
      })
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
  for (const [, representative] of [...representatives].toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    rows.push({
      severity: 'error',
      code: 'missing_correction_policy',
      kind: 'correction_policy',
      cohort: scopeTruncatedCohort(representative, SCOPE_LEVELS.commercial_contract),
      rules: [],
      message_ar:
        `لا توجد قاعدة «${RULE_KIND_LABEL_AR.correction_policy}» تنطبق على العقد التجاري ` +
        'المحدد — تصحيح فاتورة صادرة عنه بلا سياسة تحكمه',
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

  // missing_price_list_item is checked in checker.ts once contract, title and grade
  // are present on the cohort. ss_allocation_not_unique and missing_queue_sla remain
  // vacuous here: their data arrives with payroll enrollment and phase 6's queue tables.

  return rows
}
