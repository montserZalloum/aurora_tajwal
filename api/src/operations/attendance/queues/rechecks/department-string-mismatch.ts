import { PUNCH_PERIOD_SQL } from '../../ingestion/badge-ticket-settlement.js'
import { contractDepartmentNameArSql } from '../../resolution.service.js'
import type { QueueRecheck } from '../auto-close.js'

/**
 * `department_string_mismatch` — subject `{device_serial, raw_department, period}`. Raised by
 * resolution (`resolution.service.ts`'s `toResolution`) when a FILO punch resolves to a person
 * whose live contract department (`contractDepartmentNameAr`, on the punch's entry date) is
 * not the client's department string. No closer exists. Re-evaluated now with the SAME
 * comparison (`contractDepartmentNameArSql`) over every resolved FILO punch of the subject:
 * cleared when there is at least one and every one of them now matches (a contract's
 * department corrected, a contract that now covers the date). A subject with no resolved
 * punch left stays open — nothing was compared.
 */
export const departmentStringMismatchRecheck: QueueRecheck = async (items, tx) => {
  if (items.length === 0) return []
  const entryDate = `coalesce(pe.entry_date_provisional, (pe.punched_at AT TIME ZONE 'Asia/Amman')::date)`
  const { rows } = await tx.query<{ id: string; raw_department: string; punches: number; people: number }>(
    `SELECT q.id, q.subject_ref ->> 'raw_department' AS raw_department,
            count(*)::int AS punches, count(DISTINCT pe.person_id)::int AS people
       FROM review_queue_item q
       JOIN punch_event pe
         ON pe.legal_entity_id = q.legal_entity_id
        AND pe.device_serial = q.subject_ref ->> 'device_serial'
        AND pe.data_source = 'filo'
        AND pe.foreign_evidence ->> 'department' = q.subject_ref ->> 'raw_department'
        AND ${PUNCH_PERIOD_SQL} = q.subject_ref ->> 'period'
        AND pe.resolution_status = 'resolved'
        AND pe.person_id IS NOT NULL
       LEFT JOIN LATERAL (${contractDepartmentNameArSql('pe.person_id', entryDate)}) dept ON TRUE
      WHERE q.id = ANY($1::text[]) AND q.kind = 'department_string_mismatch'
      GROUP BY q.id
     HAVING count(*) FILTER (WHERE dept.name_ar IS DISTINCT FROM q.subject_ref ->> 'raw_department') = 0`,
    [items.map((item) => item.id)],
  )
  return rows.map((row) => ({
    id: row.id,
    note:
      `أُغلق تلقائياً — قسم العقد في النظام يطابق الآن «${row.raw_department}» ` +
      `لكل البصمات المحلولة (${row.punches} بصمة، ${row.people} موظف) على هذا الجهاز في الشهر`,
  }))
}
