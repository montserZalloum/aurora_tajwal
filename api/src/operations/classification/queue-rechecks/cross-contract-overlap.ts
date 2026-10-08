import type { QueueRecheck } from '../../attendance/index.js'
import { measureCrossContractOverlapRepaired } from '../person-day.js'
import { hoursText, subjectString } from './support.js'

/**
 * `cross_contract_overlap` re-check — legacy rows only (R7/1151 store no new overlap; 1140
 * carried the old ones). `autoResolveCrossContractOverlap` closes an item only when a
 * person-day classification reaches its date; this applies the same test without one
 * (`measureCrossContractOverlapRepaired`): the live interval re-check finds no positive overlap
 * and the date's records sit in a mutable period. A frozen date stays open.
 */
export const crossContractOverlapRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = subjectString(item.subject_ref, 'person_id')
    const entryDate = subjectString(item.subject_ref, 'entry_date')
    if (!personId || !entryDate) continue
    const live = await measureCrossContractOverlapRepaired(tx, item.legal_entity_id, personId, entryDate)
    if (!live) continue
    const contracts = new Set(
      live.contributions.filter((row) => row.entry_date === entryDate).map((row) => row.employment_contract_id),
    ).size
    cleared.push({
      id: item.id,
      note:
        `أُغلق تلقائياً — الفحص المباشر لفترات ${entryDate} لا يجد تداخلاً بين العقود ` +
        `(${contracts} عقد، مجموع الفترات ${hoursText(live.interval_union_seconds)} س، التداخل 0 س)`,
    })
  }
  return cleared
}
