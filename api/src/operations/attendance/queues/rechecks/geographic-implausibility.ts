import { refreshMeasuredQueueEvidence } from '../evidence.js'
import { createAlertsService } from '../../records.factories.js'
import type { QueueRecheck } from '../auto-close.js'

/**
 * `geographic_implausibility` — subject `{punch_event_id}` (the manual-entry raiser falls back
 * to `{attendance_record_id}`); the person-day is in `evidence.person_id` / `evidence.entry_date`
 * on every raiser (import, T-6 completion, manual entry). No closer exists. Re-runs the raisers'
 * own `alerts.geographic()` for that person-day:
 *
 *   · `plausible` on a day whose only two records are the two the finding named — the travel
 *     time between their sites now meets the matrix minimum. `geographic()` reports one pair
 *     per day (the first implausible, else the first evaluable) and a `plausible` does not say
 *     which, so on a longer day it may speak for another pair while the named one is now
 *     unevaluable (a matrix row archived) — that stays open;
 *   · `not_evaluated / same_site` — every record of the day is now at one site;
 *   · `not_evaluated / insufficient_records` with ONE record left that is one of the two the
 *     finding named — the conflicting record is gone and the subject's own still stands.
 * `implausible`, a missing geo / matrix row, no record at all, or a throw (a record with no
 * effective clocks) stays open: none of those measured the conflict gone.
 */
export const geographicImplausibilityRecheck: QueueRecheck = async (items, tx) => {
  const alerts = createAlertsService()
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = stringOf(item.evidence.person_id) ?? item.person_id
    const entryDate = stringOf(item.evidence.entry_date)
    if (personId === null || entryDate === null) continue
    let outcome: Awaited<ReturnType<typeof alerts.geographic>>
    // `geographic()` reads through the sweep's transaction; a failed statement there would
    // abort it for every later item, so each call gets its own savepoint.
    await tx.query('SAVEPOINT geographic_recheck')
    try {
      outcome = await alerts.geographic(personId, entryDate, item.legal_entity_id)
      await tx.query('RELEASE SAVEPOINT geographic_recheck')
    } catch {
      await tx.query('ROLLBACK TO SAVEPOINT geographic_recheck')
      continue
    }
    if (outcome.verdict === 'implausible') {
      // A day's first finding may concern another pair: refresh only the pair this item names.
      if (recordIdOf(item.evidence.earlier) === outcome.earlier.attendance_record_id &&
          recordIdOf(item.evidence.later) === outcome.later.attendance_record_id) {
        await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id,
          kind: 'geographic_implausibility', subject_ref: item.subject_ref,
          evidence: { earlier: outcome.earlier, later: outcome.later,
            observed_separation: outcome.observed_separation, required_minimum: outcome.required_minimum,
            shortfall: outcome.shortfall, matrix: outcome.matrix } }])
      }
      continue
    }
    if (outcome.verdict === 'plausible') {
      // A `plausible` outcome does not say which pair it measured, so it speaks for the named
      // pair only when that pair is the whole day.
      const named = [recordIdOf(item.evidence.earlier), recordIdOf(item.evidence.later)]
      if (named.some((id) => id === null)) continue
      const { rows: day } = await tx.query<{ total: number; named: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE ar.id = ANY($1::text[]))::int AS named
           FROM attendance_record ar
          WHERE ar.legal_entity_id = $2 AND ar.person_id = $3 AND ar.entry_date = $4::date
            AND NOT ar.voided_by_reattribution`,
        [named, item.legal_entity_id, personId, entryDate],
      )
      if (day[0]?.total !== 2 || day[0]?.named !== 2) continue
      cleared.push({
        id: item.id,
        note:
          `أُغلق تلقائياً — الفاصل بين ${outcome.matrix.site_a_name_ar} و${outcome.matrix.site_b_name_ar} ` +
          `الآن ${minutesText(outcome.observed_separation.seconds)} د، لا يقل عن الحد الأدنى ` +
          `${minutesText(outcome.required_minimum.seconds)} د`,
      })
      continue
    }
    if (outcome.verdict !== 'not_evaluated') continue
    if (outcome.reason === 'same_site') {
      cleared.push({ id: item.id, note: 'أُغلق تلقائياً — كل سجلات هذا اليوم الآن في موقع واحد، فلا انتقال بين موقعين' })
      continue
    }
    if (outcome.reason === 'insufficient_records' && outcome.site_a_id !== null) {
      const named = [recordIdOf(item.evidence.earlier), recordIdOf(item.evidence.later)].filter(
        (id): id is string => id !== null,
      )
      if (named.length === 0) continue
      const { rows } = await tx.query<{ site_name_ar: string }>(
        `SELECT s.name_ar AS site_name_ar
           FROM attendance_record ar
           JOIN site s ON s.id = ar.site_id
          WHERE ar.id = ANY($1::text[]) AND ar.legal_entity_id = $2
            AND ar.person_id = $3 AND ar.entry_date = $4::date
            AND NOT ar.voided_by_reattribution`,
        [named, item.legal_entity_id, personId, entryDate],
      )
      if (rows.length === 1) {
        cleared.push({
          id: item.id,
          note: `أُغلق تلقائياً — لم يبقَ لهذا اليوم إلا سجل واحد (${rows[0]!.site_name_ar})، فزال السجل المتعارض`,
        })
      }
    }
  }
  return cleared
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function recordIdOf(value: unknown): string | null {
  if (value === null || typeof value !== 'object') return null
  return stringOf((value as Record<string, unknown>).attendance_record_id)
}

function minutesText(seconds: number): string {
  return String(Math.round(seconds / 60))
}
