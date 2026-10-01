import type { Tx } from '../../platform/db/tx.js'

export type AttendanceApprovalReason =
  | 'unsigned'
  | 'no_sheet'
  | 'in_chain'
  | 'returned'
  | 'no_chain'
  | 'no_department'
  | 'changed_after_approval'
  | 'changed_since_run_start'
  | 'approved'

export type AttendanceDayApproval = {
  attendance_record_id: string
  legal_entity_id: string
  department_id: string | null
  department_name_ar: string | null
  employment_contract_id: string
  person_id: string
  person_name_ar: string | null
  job_no: string | null
  entry_date: string
  attendance_status: string
  daily_sheet_id: string | null
  daily_sheet_status: string | null
  approval_instance_id: string | null
  instance_state: 'at_station' | 'returned' | 'completed' | null
  current_station_id: string | null
  current_station_since: string | null
  current_station_name_ar: string | null
  approved: boolean
  /** Fingerprints exposed for run-start basis capture and freeze comparison. */
  current_fingerprint: string | null
  approved_fingerprint: string | null
  reason: AttendanceApprovalReason
}

export type AttendanceApprovalScope = {
  legalEntityId: string
  fromDate: string
  toDate: string
  departmentId?: string
  departmentIds?: readonly string[]
  employmentContractIds?: readonly string[]
}

export type AttendanceDayApprovalReader = (
  tx: Pick<Tx, 'query'>,
  scope: AttendanceApprovalScope,
) => Promise<AttendanceDayApproval[]>

let currentReader: AttendanceDayApprovalReader | undefined

/** Workflow registers the canonical fingerprint predicate here; consumers depend on this port. */
export function registerAttendanceDayApprovalReader(reader: AttendanceDayApprovalReader): void {
  currentReader = reader
}

export function readAttendanceDayApprovalPredicate(
  tx: Pick<Tx, 'query'>,
  scope: AttendanceApprovalScope,
): Promise<AttendanceDayApproval[]> {
  if (!currentReader) {
    throw new Error('attendance day approval predicate is not registered; initialize WorkflowModule first')
  }
  return currentReader(tx, scope)
}
