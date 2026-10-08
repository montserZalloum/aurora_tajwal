import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { readCycleWindowBreaches } from '../cycles/window-breach.js'
import { stringOf } from './current-runs.js'

/**
 * `cycle_window_breach` (spec §2.14, FR-PAY-16; `cycles/window-breach.ts`): a participant's
 * attendance record dated outside the cycle's declared window. Subject `{pay_cycle_id,
 * attendance_record_id}`.
 *
 * CLEARED when the detector's own read, `readCycleWindowBreaches(cycle)`, no longer lists the
 * record — the window was widened, the record's date corrected, or the contract no longer
 * participates — and the record itself still exists. A missing cycle or record stays open.
 */
export const cycleWindowBreachRecheck: QueueRecheck = async (items, tx) => {
  const byCycle = new Map<string, typeof items[number][]>()
  for (const item of items) {
    const cycleId = stringOf(item.subject_ref.pay_cycle_id)
    if (!cycleId) continue
    byCycle.set(cycleId, [...(byCycle.get(cycleId) ?? []), item])
  }
  const cleared: { id: string; note: string }[] = []
  for (const [cycleId, cycleItems] of byCycle) {
    const read = await readCycleWindowBreaches(tx, cycleId)
    if (!read) continue
    const breaching = new Set(read.breaches.map((breach) => breach.id))
    const window = `${read.cycle.period_start} – ${read.cycle.period_end ?? 'مفتوحة'}`
    for (const item of cycleItems) {
      const recordId = stringOf(item.subject_ref.attendance_record_id)
      if (!recordId || breaching.has(recordId)) continue
      const { rows } = await tx.query<{ entry_date: string }>(
        `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date FROM attendance_record WHERE id = $1`,
        [recordId],
      )
      const record = rows[0]
      if (!record) continue
      cleared.push({
        id: item.id,
        note: `سجل الحضور بتاريخ ${record.entry_date} أصبح داخل نافذة الدورة (${window}) أو لم يعد لمشارك فيها`,
      })
    }
  }
  return cleared
}
