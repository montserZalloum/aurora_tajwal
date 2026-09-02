import { Money } from '@tajwal/contracts'
import type { CompletenessRow } from '../index.js'
import { groupByWinningRule, mergedParameters, scopeTruncatedCohort, type Resolution } from './candidates.js'
import { fixLink } from './messages.js'

/**
 * BR-3 / INV-16, the two checks the ot_rule template exists to police (spec §2.4,
 * third meeting §5.2's narrowing to v1.1):
 *
 *   denominator_inversion   `premium_denominator > basic_denominator` — almost
 *                            always a misconfiguration (case D6: the premium side
 *                            copied the monthly 248 denominator while basic stayed
 *                            on المطلوب, and the ratio drifts month to month with no
 *                            contractual event behind it). ERROR.
 *   premium_below_basic      the resolved flat overtime rate is below the resolved
 *                            basic rate with MATCHED denominators — the shape of a
 *                            real negotiated flat contract (case D1: Shidiya/JPMC/GAS
 *                            daily wage, 14/8 basic against a flat 1.00). WARNING,
 *                            requiring acknowledgement (spec §2.4) — never silently
 *                            tolerated, never blocked outright either.
 *
 * Getting the two confused is expensive in both directions: an error where a
 * warning belongs blocks a live commercial contract; a warning where an error
 * belongs underpays people for years, which is what actually happened.
 *
 * One row per DISTINCT WINNING RULE, not per cohort (`candidates.ts`,
 * `groupByWinningRule`): this is a property of the rule's own resolved parameters,
 * true identically for every cohort that rule wins for.
 */

function readMoney(value: unknown): Money | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return Money.of(value)
  } catch {
    return undefined
  }
}

export function otRuleFindings(setId: string, resolutions: readonly Resolution[]): CompletenessRow[] {
  const rows: CompletenessRow[] = []

  for (const { rule, cohorts } of groupByWinningRule(resolutions).values()) {
    const representative = cohorts[0]
    if (!representative) continue
    const cohort = scopeTruncatedCohort(representative, rule.scopeLevel)
    const merged = mergedParameters(rule.parameters, rule.parameterSchema)

    const basicDenominator = readMoney(merged.basic_denominator)
    const premiumDenominator = readMoney(merged.premium_denominator)
    if (basicDenominator && premiumDenominator && premiumDenominator.cmp(basicDenominator) > 0) {
      rows.push({
        severity: 'error',
        code: 'denominator_inversion',
        kind: 'ot_rule',
        cohort,
        rules: [rule.id],
        parameter: 'premium_denominator',
        message_ar:
          'مقام الأجر الإضافي (premium_denominator) أكبر من مقام الأجر الأساسي ' +
          '(basic_denominator) — عكس في المقامات يجعل ساعة الإضافي أرخص من ساعة الأساسي (BR-3 / INV-16)',
        fix_link: fixLink(setId, rule.id, 'premium_denominator'),
      })
    }

    const basicHourly = readMoney(merged.basic_hourly)
    const premiumHourly = readMoney(merged.premium_flat_hourly)
    if (basicHourly && premiumHourly && premiumHourly.cmp(basicHourly) < 0) {
      rows.push({
        severity: 'warning',
        code: 'premium_below_basic',
        kind: 'ot_rule',
        cohort,
        rules: [rule.id],
        parameter: 'premium_flat_hourly',
        message_ar:
          'سعر ساعة الإضافي المحتسب أقل من سعر الساعة الأساسية — قد يكون هذا عقدًا تجاريًا ' +
          'متفقًا عليه لا خطأً، لكنه يتطلب اعتماد التحذير قبل التفعيل',
        fix_link: fixLink(setId, rule.id, 'premium_flat_hourly'),
      })
    }
  }

  return rows
}
