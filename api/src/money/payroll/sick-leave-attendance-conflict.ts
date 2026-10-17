import { DOMAIN_ERROR_CODES, DomainError } from '@tajwal/contracts'
import {
  lockPersonSegments,
  raiseQueueItems,
  resolveQueueSlaForEntity,
  type QueueRecheck,
  type QueueItemSla,
  type QueueItemWrite,
} from '../../operations/attendance/index.js'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'

export const SICK_LEAVE_ATTENDANCE_CONFLICT = 'sick_leave_attendance_conflict' as const

export type SickLeaveAttendanceConflict = {
  personId: string
  entryDate: string
  queueItemIds: string[]
  leaveRequestIds: string[]
  attendanceRecordIds: string[]
}

type ConflictRow = {
  legal_entity_id: string
  person_id: string
  entry_date: string
  leave_request_ids: string[]
  attendance_record_ids: string[]
  attendance_contract_ids: string[]
  department_id: string | null
  site_id: string | null
}

/** A payroll work day remains attendance evidence after a zero-pay correction; positive
 * payable time on any classified day also counts, including overtime/rest/holiday buckets. */
const payrollAttendedDayPredicate = (alias: string): string =>
  `(${alias}.roster_day_kind = 'work' OR ${alias}.actual_seconds > 0)`

/**
 * The payroll attendance predicate: a non-voided attendance record whose current
 * day_classification is a roster work day or contributes positive effective payable seconds,
 * on a date the contract is live. Bare punches, rest/absent days without payable attendance,
 * excluded records, and client-final sheets do not independently prove payroll attendance.
 */
const LIVE_CONFLICT_MEASURE_SQL = `
  WITH candidate_dates AS (
    SELECT DISTINCT ar.legal_entity_id, ar.person_id, ar.entry_date
      FROM attendance_record ar
     WHERE ar.legal_entity_id = $1
       AND ($2::text[] IS NULL OR ar.person_id = ANY($2::text[]))
       AND ($3::date IS NULL OR ar.entry_date >= $3::date)
       AND ($4::date IS NULL OR ar.entry_date <= $4::date)
       AND ($5::text[] IS NULL OR ar.id = ANY($5::text[]))
       AND ($5::text[] IS NOT NULL OR EXISTS (
             SELECT 1 FROM day_classification candidate_dc
              WHERE candidate_dc.attendance_record_id = ar.id
                AND candidate_dc.legal_entity_id = ar.legal_entity_id
                AND ${payrollAttendedDayPredicate('candidate_dc')}))
  )
  SELECT cd.legal_entity_id, cd.person_id,
         to_char(cd.entry_date, 'YYYY-MM-DD') AS entry_date,
         array_agg(DISTINCT lr.id ORDER BY lr.id) AS leave_request_ids,
         array_agg(DISTINCT ar.id ORDER BY ar.id) AS attendance_record_ids,
         array_agg(DISTINCT ar.employment_contract_id ORDER BY ar.employment_contract_id) AS attendance_contract_ids,
         min(leave_contract.department_id) AS department_id,
         min(leave_contract.site_id) AS site_id
    FROM candidate_dates cd
    JOIN attendance_record ar
      ON ar.legal_entity_id = cd.legal_entity_id
     AND ar.person_id = cd.person_id
     AND ar.entry_date = cd.entry_date
     AND NOT ar.voided_by_reattribution
    JOIN day_classification dc
      ON dc.attendance_record_id = ar.id
     AND dc.legal_entity_id = ar.legal_entity_id
     AND ${payrollAttendedDayPredicate('dc')}
    JOIN employment_contract attendance_contract
      ON attendance_contract.id = ar.employment_contract_id
     AND attendance_contract.legal_entity_id = ar.legal_entity_id
     AND attendance_contract.effective_from <= ar.entry_date
     AND (attendance_contract.effective_to IS NULL OR ar.entry_date < attendance_contract.effective_to)
    JOIN leave_request lr
      ON lr.legal_entity_id = cd.legal_entity_id
     AND lr.person_id = cd.person_id
     AND lr.status = 'approved'
     AND lr.from_date <= cd.entry_date
     AND lr.to_date >= cd.entry_date
    JOIN leave_type lt
      ON lt.id = lr.leave_type_id
     AND lt.legal_entity_id = lr.legal_entity_id
     AND lt.kind = 'sick'
    LEFT JOIN employment_contract leave_contract
      ON leave_contract.id = lr.employment_contract_id
     AND leave_contract.legal_entity_id = lr.legal_entity_id
   GROUP BY cd.legal_entity_id, cd.person_id, cd.entry_date
   ORDER BY cd.person_id, cd.entry_date`

export async function sickAttendanceConflictDatesForApproval(
  tx: Tx,
  input: { legalEntityId: string; personId: string; fromDate: string; toDate: string },
): Promise<string[]> {
  const { rows } = await tx.query<{ entry_date: string }>(
    `SELECT DISTINCT to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date
       FROM attendance_record ar
       JOIN day_classification dc
         ON dc.attendance_record_id = ar.id
        AND dc.legal_entity_id = ar.legal_entity_id
        AND ${payrollAttendedDayPredicate('dc')}
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id
        AND ec.legal_entity_id = ar.legal_entity_id
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
      WHERE ar.legal_entity_id = $1
        AND ar.person_id = $2
        AND ar.entry_date BETWEEN $3::date AND $4::date
        AND NOT ar.voided_by_reattribution
      ORDER BY entry_date`,
    [input.legalEntityId, input.personId, input.fromDate, input.toDate],
  )
  return rows.map((row) => row.entry_date).sort()
}

export async function refuseSickLeaveApprovalForAttendance(
  tx: Tx,
  input: { legalEntityId: string; personId: string; fromDate: string; toDate: string },
): Promise<void> {
  // The same advisory lock is acquired by attendance write hooks and payroll's final live
  // measurement. This serializes both orderings: either approval sees committed attendance,
  // or the writer's in-transaction recheck sees the newly approved leave.
  await lockPersonSegments(tx, input.personId)
  const conflictingDates = await sickAttendanceConflictDatesForApproval(tx, input)
  if (conflictingDates.length === 0) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.SickLeaveAttendanceConflict,
    status: 409,
    messageAr:
      `لا يمكن اعتماد الإجازة المرضية: يوجد حضور مسجّل في الأيام ${conflictingDates.join('، ')}. ` +
      'صحّح الحضور المسجّل من شاشة تصحيح الدوام ثم أعد المحاولة. وإذا كان الحضور صحيحاً، فتواصل مع المسؤول المخوّل لمراجعة الحالة.',
    messageEn:
      `Sick leave cannot be approved because payroll-effective attendance exists on ${conflictingDates.join(', ')}. Correct the attendance before retrying; if the attendance is genuine, contact an authorised administrator to review the case.`,
    details: { person_id: input.personId, conflicting_dates: conflictingDates },
  })
}

export async function reconcileSickLeaveAttendanceConflicts(
  tx: Tx,
  input: {
    legalEntityId: string
    personIds?: readonly string[]
    fromDate?: string
    toDate?: string
    attendanceRecordIds?: readonly string[]
  },
): Promise<Map<string, SickLeaveAttendanceConflict[]>> {
  const personIds = input.personIds ? [...new Set(input.personIds)].sort() : null
  const recordIds = input.attendanceRecordIds ? [...new Set(input.attendanceRecordIds)].sort() : null
  if (recordIds?.length === 0 || personIds?.length === 0) return new Map()
  const personsToLock = personIds ?? (recordIds
    ? (await tx.query<{ person_id: string }>(
        `SELECT affected.person_id
           FROM (
             SELECT ar.person_id
               FROM attendance_record ar
              WHERE ar.legal_entity_id = $1 AND ar.id = ANY($2::text[])
                AND ar.person_id IS NOT NULL
             UNION
             SELECT q.person_id
               FROM review_queue_item q
              WHERE q.legal_entity_id = $1
                AND q.kind = $3
                AND q.status <> 'resolved'
                AND q.person_id IS NOT NULL
                AND (q.evidence->'attendance_record_ids') ?| $2::text[]
           ) affected
          ORDER BY affected.person_id`,
        [input.legalEntityId, recordIds, SICK_LEAVE_ATTENDANCE_CONFLICT],
      )).rows.map((row) => row.person_id)
    : [])
  for (const personId of personsToLock) await lockPersonSegments(tx, personId)

  // When called from a record writer, include the identity/date of each changed row even if
  // correction just voided it. The live side still requires a payroll work-day classification
  // or positive effective payable seconds, so an excluded row cannot create the finding.
  const { rows } = await tx.query<ConflictRow>(LIVE_CONFLICT_MEASURE_SQL, [
    input.legalEntityId,
    personIds,
    input.fromDate ?? null,
    input.toDate ?? null,
    recordIds,
  ])
  if (rows.length === 0) return new Map()

  const { rows: entities } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [input.legalEntityId],
  )
  const entityCode = entities[0]?.code
  if (!entityCode) throw new Error(`sick leave attendance conflict: missing legal entity ${input.legalEntityId}`)
  const resolved = await resolveQueueSlaForEntity(entityCode, SICK_LEAVE_ATTENDANCE_CONFLICT)
  const roleCode = resolved?.sla.escalates_to_role ?? null
  const { rows: roles } = roleCode
    ? await tx.query<{ id: string }>('SELECT id FROM role WHERE code = $1', [roleCode])
    : { rows: [] as { id: string }[] }
  const sla: QueueItemSla = {
    dueAfterHours: resolved?.sla.due_after_hours ?? null,
    escalatesToRoleId: roles[0]?.id ?? null,
    blocksClose: false,
    queueSlaRuleId: resolved?.ruleId ?? null,
  }

  const items: QueueItemWrite<'sick_leave_attendance_conflict'>[] = rows.map((row) => ({
    kind: SICK_LEAVE_ATTENDANCE_CONFLICT,
    legalEntityId: row.legal_entity_id,
    subjectRef: { person_id: row.person_id, entry_date: row.entry_date },
    personId: row.person_id,
    departmentId: row.department_id,
    siteId: row.site_id,
    period: row.entry_date.slice(0, 7),
    severity: 'high',
    blocksCloseOverride: true,
    evidence: {
      entry_date: row.entry_date,
      leave_request_ids: row.leave_request_ids,
      attendance_record_ids: row.attendance_record_ids,
      attendance_contract_ids: row.attendance_contract_ids,
      resolution_instruction_ar:
        'صحّح الحضور المسجّل من شاشة تصحيح الدوام. وإذا كان الحضور صحيحاً، فتواصل مع المسؤول المخوّل لمراجعة الحالة.',
    },
  }))
  await raiseQueueItems(tx, items, () => sla)

  const { rows: openItems } = await tx.query<{ id: string; person_id: string; entry_date: string }>(
    `SELECT q.id, q.person_id, q.subject_ref->>'entry_date' AS entry_date
       FROM review_queue_item q
       JOIN jsonb_to_recordset($3::jsonb) AS conflict(person_id text, entry_date text)
         ON q.person_id = conflict.person_id
        AND q.subject_ref->>'entry_date' = conflict.entry_date
      WHERE q.legal_entity_id = $1
        AND q.kind = $2
        AND q.status <> 'resolved'
      ORDER BY q.person_id, q.subject_ref->>'entry_date', q.id`,
    [input.legalEntityId, SICK_LEAVE_ATTENDANCE_CONFLICT, JSON.stringify(rows.map((row) => ({
      person_id: row.person_id,
      entry_date: row.entry_date,
    })))],
  )
  const conflictsByPerson = new Map<string, SickLeaveAttendanceConflict[]>()
  for (const row of rows) {
    const queueItemIds = openItems
      .filter((item) => item.person_id === row.person_id && item.entry_date === row.entry_date)
      .map((item) => item.id)
    const conflict: SickLeaveAttendanceConflict = {
      personId: row.person_id,
      entryDate: row.entry_date,
      queueItemIds,
      leaveRequestIds: row.leave_request_ids,
      attendanceRecordIds: row.attendance_record_ids,
    }
    const list = conflictsByPerson.get(row.person_id) ?? []
    list.push(conflict)
    conflictsByPerson.set(row.person_id, list)
  }
  return conflictsByPerson
}

export async function hasSickLeaveAttendanceConflict(
  tx: Pick<Tx, 'query'>,
  legalEntityId: string,
  personId: string,
  entryDate: string,
): Promise<boolean> {
  const { rows } = await tx.query<{ conflict: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM leave_request lr
         JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.legal_entity_id = lr.legal_entity_id
         JOIN attendance_record ar
           ON ar.legal_entity_id = lr.legal_entity_id
          AND ar.person_id = lr.person_id
          AND ar.entry_date = $3::date
          AND NOT ar.voided_by_reattribution
         JOIN day_classification dc
           ON dc.attendance_record_id = ar.id
          AND dc.legal_entity_id = ar.legal_entity_id
          AND ${payrollAttendedDayPredicate('dc')}
         JOIN employment_contract ec
           ON ec.id = ar.employment_contract_id
          AND ec.legal_entity_id = ar.legal_entity_id
          AND ec.effective_from <= ar.entry_date
          AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
        WHERE lr.legal_entity_id = $1
          AND lr.person_id = $2
          AND lr.status = 'approved'
          AND lt.kind = 'sick'
          AND lr.from_date <= ar.entry_date
          AND lr.to_date >= ar.entry_date) AS conflict`,
    [legalEntityId, personId, entryDate],
  )
  return rows[0]?.conflict === true
}

export const sickLeaveAttendanceConflictRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const personId = typeof item.subject_ref.person_id === 'string' ? item.subject_ref.person_id : item.person_id
    const entryDate = typeof item.subject_ref.entry_date === 'string' ? item.subject_ref.entry_date : null
    if (!personId || !entryDate) continue
    if (await hasSickLeaveAttendanceConflict(tx, item.legal_entity_id, personId, entryDate)) continue
    cleared.push({
      id: item.id,
      note: `أُعيد قياس الحضور والإجازة المرضية في ${entryDate} ولم يعد يوجد حضور أساسي متعارض بعد تصحيح الدوام.`,
    })
  }
  return cleared
}

export async function runSickLeaveAttendanceConflictWriteCheck(input: {
  tx: Tx
  legalEntityId: string
  attendanceRecordIds: readonly string[]
  ctx: WriteContext
}): Promise<void> {
  void input.ctx // kept on the hook contract for audit-ready extension; the measured queue is payroll-owned.
  await reconcileSickLeaveAttendanceConflicts(input.tx, {
    legalEntityId: input.legalEntityId,
    attendanceRecordIds: input.attendanceRecordIds,
  })
}
