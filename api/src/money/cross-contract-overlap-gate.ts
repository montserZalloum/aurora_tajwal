import type { CrossContractOverlapPersonDay } from '@tajwal/contracts'
import type { Tx } from '../platform/db/tx.js'
import { liveCrossContractOverlap } from '../operations/attendance/cross-contract-overlap-live.js'

type RawOverlapItem = {
  id: string
  person_id: string
  entry_date: string
}

/**
 * A queue item blocks while its subject date is mutable and a contract in the current money
 * scope contributes that person-day. Its evidence is never used to discover scope or interval
 * data: the central live checker supplies the current participants and amounts.
 */
async function readItems(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  scopePredicate: string,
  values: unknown[],
): Promise<CrossContractOverlapPersonDay[]> {
  const { rows } = await tx.query<RawOverlapItem>(
    `SELECT DISTINCT rqi.id, rqi.subject_ref->>'person_id' AS person_id,
            rqi.subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item rqi
       JOIN attendance_record ar
         ON ar.legal_entity_id = rqi.legal_entity_id
        AND ar.person_id = rqi.subject_ref->>'person_id'
        AND ar.entry_date = (rqi.subject_ref->>'entry_date')::date
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
       LEFT JOIN accounting_period ap
         ON ap.department_id = ec.department_id
        AND trim(ap.year_month) = to_char(ar.entry_date, 'YYYY-MM')
      WHERE rqi.legal_entity_id = $1 AND rqi.kind = 'cross_contract_overlap'
        AND rqi.status <> 'resolved'
        AND COALESCE(ap.status, 'open') IN ('open', 'reopened')
        AND ${scopePredicate}
      ORDER BY entry_date, person_id, rqi.id`,
    [legalEntityId, ...values],
  )

  return Promise.all(rows.map(async (row) => {
    const live = await liveCrossContractOverlap(tx, legalEntityId, row.person_id, row.entry_date)
    return {
      queue_item_id: row.id,
      person_id: row.person_id,
      person_name_ar: live.person_name_ar,
      job_no: live.job_no,
      entry_date: row.entry_date,
      entry_date_label: live.entry_date_label,
      employment_contract_ids: live.employment_contract_ids,
      attendance_record_ids: live.attendance_record_ids,
      contract_labels_ar: live.contract_labels_ar,
      // Null avoids presenting a misleading zero while an unresolved, stale item still blocks
      // until classification/repair reconciliation closes it.
      overlap_seconds: live.overlap_seconds > 0 ? live.overlap_seconds : null,
    }
  }))
}

/** Billing run and invoice issue scope by the current live attendance record ids. */
export function readCrossContractOverlapBlocksForRecords(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  attendanceRecordIds: readonly string[],
): Promise<CrossContractOverlapPersonDay[]> {
  if (attendanceRecordIds.length === 0) return Promise.resolve([])
  return readItems(tx, legalEntityId, 'ar.id = ANY($2::text[])', [attendanceRecordIds])
}

/** Payroll follows PD-542's exact contract/date window. */
export function readCrossContractOverlapBlocksForContracts(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  contractIds: readonly string[],
  fromDate: string,
  toDate: string,
): Promise<CrossContractOverlapPersonDay[]> {
  if (contractIds.length === 0) return Promise.resolve([])
  return readItems(
    tx,
    legalEntityId,
    `(rqi.subject_ref->>'entry_date')::date BETWEEN $2::date AND $3::date AND ec.id = ANY($4::text[])`,
    [fromDate, toDate, contractIds],
  )
}

/** Month close is department scoped; use the same live contract departments as the gate. */
export function readCrossContractOverlapBlocksForDepartment(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  departmentId: string,
  period: string,
): Promise<CrossContractOverlapPersonDay[]> {
  return readItems(
    tx,
    legalEntityId,
    `rqi.period = $3 AND ec.department_id = $2`,
    [departmentId, period],
  )
}

/** Batched P-1 projection: one query resolves all department-month pairs in this matrix. */
export async function readCrossContractOverlapBlocksForDepartmentMonths(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  departmentIds: readonly string[],
  periods: readonly string[],
): Promise<Map<string, CrossContractOverlapPersonDay[]>> {
  if (departmentIds.length === 0 || periods.length === 0) return new Map()
  const { rows } = await tx.query<RawOverlapItem & { department_id: string; period: string }>(
    `SELECT DISTINCT rqi.id, rqi.subject_ref->>'person_id' AS person_id,
            rqi.subject_ref->>'entry_date' AS entry_date,
            ec.department_id, to_char(ar.entry_date, 'YYYY-MM') AS period
       FROM review_queue_item rqi
       JOIN attendance_record ar
         ON ar.legal_entity_id = rqi.legal_entity_id
        AND ar.person_id = rqi.subject_ref->>'person_id'
        AND ar.entry_date = (rqi.subject_ref->>'entry_date')::date
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id AND ec.legal_entity_id = ar.legal_entity_id
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
       LEFT JOIN accounting_period ap
         ON ap.department_id = ec.department_id
        AND trim(ap.year_month) = to_char(ar.entry_date, 'YYYY-MM')
      WHERE rqi.legal_entity_id = $1 AND rqi.kind = 'cross_contract_overlap'
        AND rqi.status <> 'resolved'
        AND ec.department_id = ANY($2::text[])
        AND to_char(ar.entry_date, 'YYYY-MM') = ANY($3::text[])
        AND COALESCE(ap.status, 'open') IN ('open', 'reopened')
      ORDER BY to_char(ar.entry_date, 'YYYY-MM'), ec.department_id, rqi.id`,
    [legalEntityId, departmentIds, periods],
  )
  const grouped = new Map<string, CrossContractOverlapPersonDay[]>()
  for (const row of rows) {
    const live = await liveCrossContractOverlap(tx, legalEntityId, row.person_id, row.entry_date)
    const key = `${row.department_id}|${row.period}`
    const items = grouped.get(key) ?? []
    if (!items.some((item) => item.queue_item_id === row.id)) {
      items.push({
        queue_item_id: row.id,
        person_id: row.person_id,
        person_name_ar: live.person_name_ar,
        job_no: live.job_no,
        entry_date: row.entry_date,
        entry_date_label: live.entry_date_label,
        employment_contract_ids: live.employment_contract_ids,
        attendance_record_ids: live.attendance_record_ids,
        contract_labels_ar: live.contract_labels_ar,
        overlap_seconds: live.overlap_seconds > 0 ? live.overlap_seconds : null,
      })
      grouped.set(key, items)
    }
  }
  return grouped
}
