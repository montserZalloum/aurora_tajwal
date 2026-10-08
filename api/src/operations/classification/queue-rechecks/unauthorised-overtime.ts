import type { QueueRecheck } from '../../attendance/index.js'
import { hoursText, recordsClassificationFresh, subjectString } from './support.js'

/**
 * `unauthorised_overtime` re-check. The runner raises the item when a record's classification
 * leaves `authorisation.unauthorisedSeconds > 0` and persists exactly that number as
 * `day_classification.unauthorised_overtime_seconds`; it closes the item only when a real
 * authorisation covers it (`authorisation_attached`). Every other way the seconds reach zero —
 * the roster extended, an OT rule changed, the record corrected or reattributed away — leaves
 * the item open. This reads the PERSISTED classification of the subject
 * `{employment_contract_id, entry_date}` (never runs the classifier):
 *
 *   · every record of the contract-day voided by reattribution → nothing left to authorise;
 *   · otherwise every live record classified and fresh, and their unauthorised seconds sum to 0.
 *
 * A subject with no record at all, or an unclassified/stale one, stays open. A person's
 * `accepted_unauthorised` is a resolution, so the sweep never hands such an item here.
 */
export const unauthorisedOvertimeRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const contractId = subjectString(item.subject_ref, 'employment_contract_id')
    const entryDate = subjectString(item.subject_ref, 'entry_date')
    if (!contractId || !entryDate) continue
    const { rows } = await tx.query<{
      id: string
      voided: boolean
      classified: boolean
      overtime_seconds: number | null
      authorised_overtime_seconds: number | null
      unauthorised_overtime_seconds: number | null
    }>(
      `SELECT ar.id, ar.voided_by_reattribution AS voided, dc.id IS NOT NULL AS classified,
              dc.overtime_seconds, dc.authorised_overtime_seconds, dc.unauthorised_overtime_seconds
         FROM attendance_record ar
         LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id
        WHERE ar.legal_entity_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date
        ORDER BY ar.id`,
      [item.legal_entity_id, contractId, entryDate],
    )
    if (rows.length === 0) continue
    const live = rows.filter((row) => !row.voided)
    if (live.length === 0) {
      cleared.push({
        id: item.id,
        note: `أُغلق تلقائياً — أُلغي سجل حضور العقد في ${entryDate} بإعادة الإسناد، فلم تبقَ ساعات إضافية غير مفوَّضة`,
      })
      continue
    }
    if (live.some((row) => !row.classified)) continue
    const liveRecords = live.map((row) => ({ id: row.id, employment_contract_id: contractId }))
    if (!(await recordsClassificationFresh(liveRecords, entryDate))) continue
    const unauthorised = live.reduce((sum, row) => sum + Number(row.unauthorised_overtime_seconds ?? 0), 0)
    if (unauthorised > 0) continue
    const overtime = live.reduce((sum, row) => sum + Number(row.overtime_seconds ?? 0), 0)
    const authorised = live.reduce((sum, row) => sum + Number(row.authorised_overtime_seconds ?? 0), 0)
    cleared.push({
      id: item.id,
      note:
        `أُغلق تلقائياً — التصنيف الحالي ليوم ${entryDate} بلا ساعات إضافية غير مفوَّضة: ` +
        `الإضافي ${hoursText(overtime)} س، المفوَّض منه ${hoursText(authorised)} س`,
    })
  }
  return cleared
}
