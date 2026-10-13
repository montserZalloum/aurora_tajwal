import { refreshMeasuredQueueEvidence } from '../../attendance/queues/evidence.js'
import type { QueueRecheck } from '../../attendance/index.js'
import { measurePersonDayAlertConditions } from '../person-day.js'
import { hoursText, liveRecordsOf, recordsClassificationFresh, subjectString } from './support.js'

const OVER_16H_SECONDS = 16 * 3600
const OVER_24H_SECONDS = 24 * 3600

/**
 * `over_16h_person_day` / `over_24h_person_day` re-check. The authoritative §2.7 measurement
 * (`measurePersonDayAlertConditions`: the person-day's current day rows, the interval-deduplicated
 * total, the 24 h roster-window suppression for 16 h) decides — the same predicate the
 * person-day pass reconciles with, which only runs when a classification run reaches the day.
 *
 * Measured only when every LIVE record of the person-day has a fresh classification; a
 * person-day whose records were all voided measures zero. A frozen (proposed/closed) month is
 * NOT excluded: its day rows stay readable and frozen, so the measurement is the one the month
 * was frozen with — when that says the threshold is not crossed, the item was stale already.
 */
function personDayAlertRecheck(kind: 'over_16h_person_day' | 'over_24h_person_day'): QueueRecheck {
  return async (items, tx) => {
    const cleared: { id: string; note: string }[] = []
    for (const item of items) {
      const personId = subjectString(item.subject_ref, 'person_id')
      const entryDate = subjectString(item.subject_ref, 'entry_date')
      if (!personId || !entryDate) continue
      const live = await liveRecordsOf(tx, { legalEntityId: item.legal_entity_id, personId, entryDate })
      if (!(await recordsClassificationFresh(live, entryDate))) continue
      const measured = await measurePersonDayAlertConditions(tx, item.legal_entity_id, personId, entryDate)
      if (!measured) continue
      // Every live record must be one of the measured rows: a live record outside them is
      // unclassified in a way the freshness reader did not see (out of its contract window).
      const measuredIds = new Set(measured.attendanceRecordIds)
      if (live.some((record) => !measuredIds.has(record.id))) continue
      const due = kind === 'over_16h_person_day' ? measured.over16hDue : measured.over24hDue
      if (due) {
        await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id, kind,
          subject_ref: item.subject_ref, evidence: { total_payable_seconds: measured.total,
            total_actual_seconds: measured.total, contributions: measured.contributions,
            threshold_seconds: kind === 'over_16h_person_day' ? OVER_16H_SECONDS : OVER_24H_SECONDS } }])
        continue
      }
      const threshold = kind === 'over_16h_person_day' ? OVER_16H_SECONDS : OVER_24H_SECONDS
      let note: string
      if (live.length === 0) {
        note = `أُغلق تلقائياً — لم يبقَ للعامل سجل حضور قائم في ${entryDate}، فمجموع اليوم 0 س`
      } else if (measured.total > threshold) {
        // Only the 16 h kind can be over its threshold and not due: the roster explains it.
        note =
          `أُغلق تلقائياً — مجموع اليوم ${hoursText(measured.total)} س يفسّره الروستر ` +
          `(وردية أو استثناء تغطية 24 ساعة في ${entryDate})`
      } else {
        note =
          `أُغلق تلقائياً — مجموع يوم العامل ${hoursText(measured.total)} س لم يعد يتجاوز ` +
          `${hoursText(threshold)} س في ${entryDate}`
      }
      cleared.push({ id: item.id, note })
    }
    return cleared
  }
}

export const over16hPersonDayRecheck = personDayAlertRecheck('over_16h_person_day')
export const over24hPersonDayRecheck = personDayAlertRecheck('over_24h_person_day')
