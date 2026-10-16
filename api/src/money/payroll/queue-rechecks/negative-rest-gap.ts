import { refreshMeasuredQueueEvidence } from '../../../operations/attendance/queues/evidence.js'
import type { QueueRecheck } from '../../../operations/attendance/index.js'
import { hoursText } from '../../../operations/classification/queue-rechecks/support.js'
import { currentRunsForPersonMonth, isPeriod, stringOf } from './current-runs.js'

/**
 * `negative_rest_gap` (spec §2.5, v1.1 correction 2): the rest calculator's un-clamped gap
 * `nominal × employed − roster` came out below zero for a monthly contract
 * (`templates/rest-proration.ts`), and the run raised it from `evaluateAndPersist`. The run
 * persists the measurement on the slip's `rest_entitlement.unclamped_gap_seconds`.
 *
 * THE ITEM IS MEASURED BY ITS PERSON-MONTH. The subject is `{employment_contract_id,
 * period}` (contracts' `SUBJECT_REF_KEYS`; items raised before that fix were stored with
 * `{}`), so the re-check reads the item's `person_id` and `period` columns, which every
 * version carries, and measures every contract of that person: it clears only when none of
 * them has a negative gap — conservative for a person with two monthly contracts.
 *
 * CLEARED when every current run slot of the person-month (`current-runs.ts`) carries the
 * person's slips, none of them is halted (a halted slip is a net-0 placeholder with no rest
 * row — nothing measured), the item's own contract (when the subject names one) has a slip,
 * and none of their `rest_entitlement` rows has a negative un-clamped gap.
 */
export const negativeRestGapRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = item.person_id ?? stringOf(item.subject_ref.person_id)
    const period = item.period ?? stringOf(item.subject_ref.period)
    if (!personId || !isPeriod(period)) continue
    const current = await currentRunsForPersonMonth(tx, item.legal_entity_id, personId, period)
    if (!current.measurable) continue
    const contractId = stringOf(item.subject_ref.employment_contract_id)
    const { rows } = await tx.query<{
      slips: number
      negative: number
      halted: number
      subject_slips: number
      min_gap: string | null
      subject_gap: string | null
    }>(
      `SELECT count(DISTINCT p.id)::int AS slips,
              count(*) FILTER (WHERE re.unclamped_gap_seconds < 0)::int AS negative,
              count(DISTINCT p.id) FILTER (WHERE p.status = 'halted')::int AS halted,
              count(DISTINCT p.id) FILTER (WHERE p.employment_contract_id = $4)::int AS subject_slips,
              min(re.unclamped_gap_seconds)::text AS min_gap,
              min(re.unclamped_gap_seconds) FILTER (WHERE p.employment_contract_id = $4)::text AS subject_gap
         FROM payslip p
         LEFT JOIN rest_entitlement re ON re.payslip_id = p.id
        WHERE p.payroll_run_id = ANY($1::text[]) AND p.person_id = $2 AND trim(p.period_ref) = $3`,
      [current.runIds, personId, period, contractId],
    )
    const row = rows[0]
    if (!row || row.slips === 0 || row.halted > 0) continue
    if (row.negative > 0) {
      // A contract-keyed item must carry its own measured gap, not another contract's minimum.
      if (contractId !== null && row.subject_gap !== null && Number(row.subject_gap) < 0) {
        await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id,
          kind: 'negative_rest_gap', subject_ref: item.subject_ref,
          evidence: { unclamped_gap_seconds: Number(row.subject_gap) } }])
      }
      continue
    }
    // A keyed item names its contract: with no current slip for it (voided, dropped from the
    // re-run) its gap was not measured, whatever the person's other contracts show.
    if (contractId !== null && row.subject_slips === 0) continue
    const minGapHours = row.min_gap === null ? null : hoursText(Number(row.min_gap))
    cleared.push({
      id: item.id,
      note:
        `أُعيد احتساب رواتب ${period}: لا توجد فجوة راحة سالبة في التشغيل الحالي ` +
        (minGapHours === null
          ? `(${row.slips} قسيمة، لا استحقاق راحة شهري محسوب)`
          : `(أدنى فجوة غير مقيّدة ${minGapHours} ساعة عبر ${row.slips} قسيمة)`),
    })
  }
  return cleared
}
