import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { loadIncomeTaxBrackets } from '../tax/brackets.service.js'
import { isPeriod, stringOf } from './current-runs.js'

/** The last day of a `YYYY-MM` month — the as-of date the tax calculator reads brackets at. */
function lastDayOfMonth(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
}

/**
 * `tax_brackets_missing` (spec §2.10, DD-5): the income-tax calculator found NO bracket
 * effective on the period's last day (`tax/calculator.ts` — `brackets.length === 0` throws
 * `TaxBracketsMissing`, the run raises this item). Subject `{legal_entity_id, period}`.
 *
 * CLEARED when the SAME loader the calculator calls, `loadIncomeTaxBrackets(entity, last day)`,
 * now returns at least one bracket — the raising condition read through the raiser's own
 * function, never a second copy of its SQL. The slips the gap halted stay `tax_brackets_empty`
 * until the month is re-run; that is the run's halt, not this item's finding.
 */
export const taxBracketsMissingRecheck: QueueRecheck = async (items) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const legalEntityId = stringOf(item.subject_ref.legal_entity_id)
    const period = stringOf(item.subject_ref.period)
    if (legalEntityId !== item.legal_entity_id || !isPeriod(period)) continue
    const asOf = lastDayOfMonth(period)
    const brackets = await loadIncomeTaxBrackets(legalEntityId, asOf)
    if (brackets.length === 0) continue
    cleared.push({
      id: item.id,
      note: `أصبحت شرائح ضريبة الدخل سارية للفترة ${period}: ${brackets.length} شريحة نافذة في ${asOf}`,
    })
  }
  return cleared
}
