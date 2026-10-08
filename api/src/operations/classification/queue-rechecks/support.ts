import type { Tx } from '../../../platform/db/tx.js'
import { readClassificationCoverageGaps } from '../coverage.js'

/** Hours with up to two decimals — the notes' number format (`settledRosterMismatchNote`). */
export function hoursText(seconds: number): string {
  return String(Math.round((seconds / 3600) * 100) / 100)
}

/** A string field of a subject_ref, or null. */
export function subjectString(subject: Record<string, unknown>, key: string): string | null {
  const value = subject[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The live (not voided-by-reattribution) attendance records of one person-day or contract-day. */
export async function liveRecordsOf(
  tx: Tx,
  input: { legalEntityId: string; entryDate: string; personId?: string; contractId?: string },
): Promise<Array<{ id: string; employment_contract_id: string }>> {
  const { rows } = await tx.query<{ id: string; employment_contract_id: string }>(
    `SELECT ar.id, ar.employment_contract_id
       FROM attendance_record ar
      WHERE ar.legal_entity_id = $1 AND ar.entry_date = $2::date
        AND ($3::text IS NULL OR ar.person_id = $3)
        AND ($4::text IS NULL OR ar.employment_contract_id = $4)
        AND NOT ar.voided_by_reattribution
      ORDER BY ar.id`,
    [input.legalEntityId, input.entryDate, input.personId ?? null, input.contractId ?? null],
  )
  return rows
}

/**
 * True when every one of `records` has a current classification by the 0408/1102 freshness
 * reader (`classification_coverage_gaps`: neither missing nor stale). A re-check reads the
 * persisted classification only when it is fresh — an unclassified or drifted day is not a
 * measurement, and the drain will reclassify it (whose own reconciliation then acts).
 */
export async function recordsClassificationFresh(
  records: ReadonlyArray<{ id: string; employment_contract_id: string }>,
  entryDate: string,
): Promise<boolean> {
  if (records.length === 0) return true
  const gaps = await readClassificationCoverageGaps({
    contractIds: records.map((record) => record.employment_contract_id),
    from: entryDate,
    to: entryDate,
  })
  const ids = new Set(records.map((record) => record.id))
  return !gaps.some((gap) => ids.has(gap.attendance_record_id))
}
