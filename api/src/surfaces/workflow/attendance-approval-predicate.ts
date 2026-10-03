import {
  registerAttendanceDayApprovalReader,
  type AttendanceApprovalReason,
  type AttendanceApprovalScope,
  type AttendanceDayApproval,
} from '../../kernel/approval/index.js'
import type { Tx } from '../../platform/db/tx.js'
import { isAttendanceChainValid } from './chain.service.js'
import { loadDailySheetSnapshots, sheetFingerprintsMatch } from './sheet-fingerprint.js'

export type { AttendanceApprovalReason, AttendanceApprovalScope, AttendanceDayApproval }

type AttendanceDayApprovalSource = {
  attendance_record_id: string
  legal_entity_id: string
  department_id: string | null
  department_name_ar: string | null
  employment_contract_id: string
  person_id: string
  person_name_ar: string | null
  job_no: string | null
  entry_date: string | Date
  daily_sheet_id: string | null
  daily_sheet_status: string | null
  effective_client_chain_id: string | null
  approval_instance_id: string | null
  instance_state: 'at_station' | 'returned' | 'completed' | null
  current_station_id: string | null
  current_station_since: string | Date | null
  approved_fingerprint: string | null
  current_station_name_ar: string | null
  structural_reason: string
}

function dayString(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10)
}

function instantString(value: string | Date | null): string | null {
  if (value === null) return null
  const parsed = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(parsed.getTime())) throw new Error(`invalid station timestamp: ${String(value)}`)
  return parsed.toISOString()
}

/**
 * The one predicate used by approval-dependent gates. The SQL view owns row-to-sheet
 * resolution and workflow state; the current fingerprint is recomputed with the same
 * TypeScript function the approval engine records at submit and completion. This keeps
 * fingerprint encoding defined once and reads all sheet rows in one batch per scope.
 */
export async function readAttendanceDayApprovals(
  tx: Pick<Tx, 'query'>,
  scope: AttendanceApprovalScope,
): Promise<AttendanceDayApproval[]> {
  const hasRecordScope = scope.attendanceRecordIds !== undefined
  const hasDepartmentScope = Boolean(scope.departmentId) || scope.departmentIds !== undefined
  const hasContractScope = scope.employmentContractIds !== undefined
  if ((scope.fromDate === undefined) !== (scope.toDate === undefined)) {
    throw new Error('attendance approval predicate requires both fromDate and toDate')
  }
  if (scope.fromDate === undefined && scope.toDate === undefined && !hasRecordScope) {
    throw new Error('attendance approval predicate requires a bounded date or record-id scope')
  }
  if (
    (hasRecordScope && scope.attendanceRecordIds?.length === 0 && !hasDepartmentScope && !hasContractScope) ||
    (hasDepartmentScope && scope.departmentId === undefined && scope.departmentIds?.length === 0 && !hasContractScope) ||
    (hasContractScope && scope.employmentContractIds?.length === 0 && !hasDepartmentScope)
  ) return []

  const values: unknown[] = [scope.legalEntityId]
  const where = ['approval.legal_entity_id = $1']
  if (scope.fromDate !== undefined && scope.toDate !== undefined) {
    values.push(scope.fromDate, scope.toDate)
    where.push(`approval.entry_date >= $${values.length - 1}::date`)
    where.push(`approval.entry_date <= $${values.length}::date`)
  }
  const departmentPredicates: string[] = []
  if (scope.departmentId) {
    values.push(scope.departmentId)
    departmentPredicates.push(`approval.department_id = $${values.length}`)
  }
  if (scope.departmentIds) {
    values.push([...scope.departmentIds])
    departmentPredicates.push(`approval.department_id = ANY($${values.length}::text[])`)
  }
  if (scope.attendanceRecordIds !== undefined) {
    values.push([...scope.attendanceRecordIds])
    where.push(`approval.attendance_record_id = ANY($${values.length}::text[])`)
  }
  const contractPredicate = scope.employmentContractIds !== undefined
    ? (() => {
        values.push([...scope.employmentContractIds!])
        return `approval.employment_contract_id = ANY($${values.length}::text[])`
      })()
    : null
  const departmentPredicate = departmentPredicates.length > 0
    ? `(${departmentPredicates.join(' OR ')})`
    : null
  // Close scopes are the union of records belonging to the department and records priced
  // from that department's contracts. Each row still resolves approval by its own department.
  if (departmentPredicate && contractPredicate) {
    where.push(`(${departmentPredicate} OR ${contractPredicate})`)
  } else if (departmentPredicate) {
    where.push(departmentPredicate)
  } else if (contractPredicate) {
    where.push(contractPredicate)
  }

  const { rows } = await tx.query<AttendanceDayApprovalSource>(
    `SELECT approval.attendance_record_id, approval.legal_entity_id,
            approval.department_id, approval.employment_contract_id, approval.person_id,
            approval.person_name_ar, approval.job_no, approval.entry_date,
            approval.daily_sheet_id, approval.daily_sheet_status,
            approval.effective_client_chain_id, approval.approval_instance_id,
            approval.instance_state, approval.current_station_id, approval.current_station_since,
            approval.approved_fingerprint, approval.current_station_name_ar,
            approval.department_name_ar,
            approval.structural_reason
       FROM attendance_day_approval approval
      WHERE ${where.join(' AND ')}
      ORDER BY approval.entry_date, approval.department_id NULLS FIRST, approval.person_name_ar,
               approval.attendance_record_id`,
    values,
  )

  // Validate each configured chain once for this read. A client chain may remain
  // dated and present after its preparer role loses the manage permission required
  // by §6.3; such a day is a chain blocker, not an unsigned sheet.
  const chainValidity = new Map<string, boolean>()
  const chainIds = [...new Set(rows.flatMap((row) => row.effective_client_chain_id ? [row.effective_client_chain_id] : []))]
  for (const chainId of chainIds) {
    chainValidity.set(chainId, await isAttendanceChainValid(tx, chainId))
  }

  const sheetIds = [...new Set(rows.flatMap((row) => row.daily_sheet_id ? [row.daily_sheet_id] : []))]
  const snapshots = await loadDailySheetSnapshots(tx, sheetIds)

  // A sheet whose LIVE instance is `returned` normally means a human sent it back. But a
  // post-approval content change reaches the same state by a different road: PD-658's
  // `restartCompleted` (sheet-recheck.ts) supersedes the `completed` instance and inserts a
  // fresh one at the preparer in state `returned`, with `approved_fingerprint` NULL because
  // nothing has been approved since. The ladder below would read that as «a human returned it»,
  // which is a different fact and a different instruction to the person staring at a refusal.
  //
  // It matters because the two gates disagree about whether they caused the recheck.
  // `payment start` re-classifies before it builds its own refusal (run/service.ts's
  // `classifyAndReadPayrollCoverage`), and that re-classification is what fires the recheck —
  // so `start` reads `returned` and names the CONSEQUENCE, while close, proposeClose and freeze,
  // which never re-classify, read the `completed` instance and correctly name
  // `changed_after_approval`. One defect, three gates, two different reasons, and the one that
  // ran the recheck is the one that lost the information.
  //
  // So the reason is recovered from the evidence rather than from the state name: a `returned`
  // instance whose sheet has a SUPERSEDED predecessor that carried an approval, and whose
  // fingerprint no longer describes the sheet, is reporting that approval being overtaken —
  // the same fact the `completed` arm reports one branch down, with the same reason. A genuine
  // human return cannot match: it keeps the same instance, which was never `completed`, so it
  // has no superseded predecessor to point at.
  const recheckRestarted = new Set<string>()
  if (sheetIds.length > 0) {
    const { rows: superseded } = await tx.query<{ daily_sheet_id: string }>(
      `SELECT DISTINCT daily_sheet_id
         FROM approval_instance
        WHERE daily_sheet_id = ANY($1::text[])
          AND state = 'superseded'
          AND approved_fingerprint IS NOT NULL`,
      [sheetIds],
    )
    for (const row of superseded) {
      const current = snapshots.get(row.daily_sheet_id)
      if (!current) continue
      const { rows: prior } = await tx.query<{ approved_fingerprint: string }>(
        `SELECT approved_fingerprint FROM approval_instance
          WHERE daily_sheet_id = $1 AND state = 'superseded' AND approved_fingerprint IS NOT NULL
          ORDER BY cycle DESC LIMIT 1`,
        [row.daily_sheet_id],
      )
      const stored = prior[0]?.approved_fingerprint
      if (stored && !sheetFingerprintsMatch(stored, current.rows)) recheckRestarted.add(row.daily_sheet_id)
    }
  }

  return rows.map((row) => {
    let reason: AttendanceApprovalReason
    const currentFingerprint = row.daily_sheet_id
      ? snapshots.get(row.daily_sheet_id)?.fingerprint ?? null
      : null
    if (!row.department_id) {
      reason = 'no_department'
    } else if (!row.effective_client_chain_id || !chainValidity.get(row.effective_client_chain_id)) {
      reason = 'no_chain'
    } else if (!row.daily_sheet_id) {
      reason = 'no_sheet'
    } else if (row.instance_state === 'returned') {
      // A human return stays `returned`. A PD-658 recheck restart over an overtaken approval
      // reports the change that caused it — the same reason the `completed` arm gives below,
      // so every gate names one cause.
      reason = row.daily_sheet_id && recheckRestarted.has(row.daily_sheet_id)
        ? 'changed_after_approval'
        : 'returned'
    } else if (row.instance_state === 'at_station') {
      reason = 'in_chain'
    } else if (row.instance_state === 'completed') {
      // The comparison is the version-aware one, not string equality: a pre-deploy
      // (v1) approval must keep comparing in v1 or the deploy would re-open every
      // approved sheet, while a v2 approval also has to notice an open
      // `segment_conflict` (PD-673 §15.4). `currentFingerprint` stays as the
      // presence test it was — a sheet with no snapshot cannot be approved.
      reason = currentFingerprint !== null &&
        sheetFingerprintsMatch(row.approved_fingerprint, snapshots.get(row.daily_sheet_id)?.rows ?? [])
        ? 'approved'
        : 'changed_after_approval'
    } else {
      reason = 'unsigned'
    }

    return {
      attendance_record_id: row.attendance_record_id,
      legal_entity_id: row.legal_entity_id,
      department_id: row.department_id,
      department_name_ar: row.department_name_ar,
      employment_contract_id: row.employment_contract_id,
      person_id: row.person_id,
      person_name_ar: row.person_name_ar,
      job_no: row.job_no,
      entry_date: dayString(row.entry_date),
      daily_sheet_id: row.daily_sheet_id,
      daily_sheet_status: row.daily_sheet_status,
      approval_instance_id: row.approval_instance_id,
      instance_state: row.instance_state,
      current_station_id: row.current_station_id,
      current_station_since: instantString(row.current_station_since),
      current_station_name_ar: row.current_station_name_ar,
      approved: reason === 'approved',
      current_fingerprint: currentFingerprint,
      approved_fingerprint: row.approved_fingerprint,
      reason,
    }
  })
}

registerAttendanceDayApprovalReader(readAttendanceDayApprovals)
