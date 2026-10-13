import { refreshMeasuredQueueEvidence } from '../../../operations/attendance/queues/evidence.js'
import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { readUnexplainedDuplicates } from '../duplicates/detector.js'
import { isPeriod, stringOf } from './current-runs.js'

/**
 * `cross_statement_duplicate` (INV-4's detective half, `duplicates/detector.ts`): one attendance
 * record on payable lines of more than one slip of the period, unexplained by an applied
 * `internal_transfer`. Subject `{person_id, entry_date}`; the item's `period` is the period the
 * detector read.
 *
 * CLEARED when the detector's own read, `readUnexplainedDuplicates(period)`, no longer lists the
 * person-day — the duplicate line was reversed, or an applied transfer now explains it. The
 * person must still exist; an item with no period stays open.
 */
export const crossStatementDuplicateRecheck: QueueRecheck = async (items, tx) => {
  const byPeriod = new Map<string, typeof items[number][]>()
  for (const item of items) {
    const period = item.period
    if (!isPeriod(period)) continue
    byPeriod.set(period, [...(byPeriod.get(period) ?? []), item])
  }
  const cleared: { id: string; note: string }[] = []
  for (const [period, periodItems] of byPeriod) {
    const groups = await readUnexplainedDuplicates(tx, period)
    const still = new Map(groups.map((group) => [`${group.legalEntityId}|${group.personId}|${group.entryDate}`, group]))
    for (const item of periodItems) {
      const personId = stringOf(item.subject_ref.person_id)
      const entryDate = stringOf(item.subject_ref.entry_date)
      if (!personId || !entryDate) continue
      const group = still.get(`${item.legal_entity_id}|${personId}|${entryDate}`)
      if (group) {
        await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id,
          kind: 'cross_statement_duplicate', subject_ref: item.subject_ref,
          evidence: { record_ids: [...group.recordIds], payslip_ids: [...group.payslipIds],
            amounts: [...group.amounts], payable_seconds: group.payableSeconds } }])
        continue
      }
      const { rows } = await tx.query<{ one: number }>(`SELECT 1 AS one FROM person WHERE id = $1`, [personId])
      if (rows.length === 0) continue
      cleared.push({
        id: item.id,
        note: `لم يعد سجل الحضور ليوم ${entryDate} مدفوعاً على أكثر من قسيمة في رواتب ${period} دون نقل داخلي معتمد`,
      })
    }
  }
  return cleared
}
