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
import { fixedPayExemptVerdicts } from '../../operations/attendance/facts/fixed-pay-exempt.js'
import { rosterDays } from '../../operations/rostering/projections/roster-day.js'

/** Persisted queue / halt key; retain the old sick-prefixed value for stored-row compatibility. */
export const LEAVE_ATTENDANCE_CONFLICT_KIND = 'sick_leave_attendance_conflict' as const
export const SICK_LEAVE_ATTENDANCE_CONFLICT = LEAVE_ATTENDANCE_CONFLICT_KIND
/** Queue kind re-measured by the approved-leave correction workflow. */
export const LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND = LEAVE_ATTENDANCE_CONFLICT_KIND

export type SickLeaveAttendanceConflict = {
  personId: string
  entryDate: string
  queueItemIds: string[]
  leaveRequestIds: string[]
  leaveTypeNamesAr: string[]
  attendanceRecordIds: string[]
}

type ConflictRow = {
  legal_entity_id: string
  person_id: string
  entry_date: string
  leave_request_ids: string[]
  leave_type_names_ar: string[]
  attendance_record_ids: string[]
  attendance_contract_ids: string[]
  leave_contract_ids: string[]
  department_id: string | null
  site_id: string | null
}

/** Effective, attributed attendance is priceable only with positive payable seconds. */
const payrollAttendedDayPredicate = (alias: string): string => `${alias}.payable_seconds > 0`

/**
 * The request-level G-93 predicate mirrors the money kernel's `tier_applied` precedence.
 * Approved snapshots with a positive day are eligible as a whole request, including any
 * zero-priced tail dates. Only legacy requests with no applied entries consult the active
 * unconditional type ladder and the kernel's 100% fallback. Sick remains eligible by its
 * established rule, even when its approved snapshot is entirely zero.
 */
/** One non-sick leave day's paid predicate; mirrors tier-pct.ts snapshot and fallback order. */
export function leaveAttendanceConflictDayPositiveSql(
  requestAlias = 'lr',
  dayIndexExpression = 'covered.day_index',
): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(requestAlias)) throw new Error(`invalid SQL alias: ${requestAlias}`)
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/i.test(dayIndexExpression)) {
    throw new Error(`invalid SQL day-index expression: ${dayIndexExpression}`)
  }
  const appliedArray = `CASE
    WHEN jsonb_typeof(${requestAlias}.tier_applied) = 'array' THEN ${requestAlias}.tier_applied
    ELSE '[]'::jsonb
  END`
  const parsedStringPct = (entry: string, field: 'pct' | 'pay_percentage') => `CASE
      WHEN jsonb_typeof(${entry}->'${field}') = 'string' THEN CASE
        WHEN btrim(${entry}->>'${field}') = '' THEN 0::numeric
        WHEN btrim(${entry}->>'${field}') ~ '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
          THEN btrim(${entry}->>'${field}')::numeric
        ELSE 0::numeric
      END
      ELSE NULL::numeric
    END`
  const appliedEntry = `(${appliedArray} -> (${dayIndexExpression} - 1))`
  const appliedPct = `CASE
    WHEN ${parsedStringPct(appliedEntry, 'pct')} IS NOT NULL
      THEN ${parsedStringPct(appliedEntry, 'pct')}
    ELSE ${parsedStringPct(appliedEntry, 'pay_percentage')}
  END`
  const snapshotPct = `CASE
    WHEN jsonb_typeof(${requestAlias}.tier_applied) = 'array'
     AND jsonb_array_length(${appliedArray}) >= ${dayIndexExpression}
      THEN ${appliedPct}
    ELSE NULL::numeric
  END`
  return `COALESCE(
    ${snapshotPct},
    (
      SELECT tier.pay_percentage
        FROM leave_tier tier
       WHERE tier.leave_type_id = ${requestAlias}.leave_type_id
         AND tier.condition_kind = 'none'
         AND tier.archived_at IS NULL
         AND tier.from_day <= ${dayIndexExpression}
         AND (tier.to_day IS NULL OR tier.to_day >= ${dayIndexExpression})
       ORDER BY tier.sequence
       LIMIT 1
    ),
    100.00::numeric
  ) > 0`
}

export function leaveAttendanceConflictEligibleSql(requestAlias = 'lr', typeAlias = 'lt'): string {
  for (const alias of [requestAlias, typeAlias]) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`invalid SQL alias: ${alias}`)
  }
  return `(
    ${typeAlias}.kind = 'sick'
    OR EXISTS (
      SELECT 1
        FROM generate_series(
          1,
          (${requestAlias}.to_date - ${requestAlias}.from_date) + 1
        ) AS covered(day_index)
       WHERE ${leaveAttendanceConflictDayPositiveSql(requestAlias, 'covered.day_index')}
    )
  )`
}

function hasNonExemptPayableComponents(
  attendanceContractIds: Iterable<string>,
  leaveContractIds: Iterable<string>,
  entryDate: string,
  exemptByContractDate: ReadonlyMap<string, boolean>,
): boolean {
  const hasNonExempt = (contractIds: Iterable<string>) => [...contractIds].some(
    (contractId) => exemptByContractDate.get(`${contractId}|${entryDate}`) !== true,
  )
  return hasNonExempt(attendanceContractIds) && hasNonExempt(leaveContractIds)
}

/**
 * The payroll attendance predicate: a non-voided, complete, attributed attendance record
 * with positive effective payable seconds on a date the contract is live. Classification may
 * still be pending after import, so day_classification is deliberately not required. Bare
 * punches, absent/excluded/rest records without payable time, and client-final sheets do not
 * independently prove payroll attendance.
 */
const LIVE_CONFLICT_MEASURE_SQL = `
  WITH candidate_dates AS (
    SELECT DISTINCT ar.legal_entity_id, ar.person_id, ar.entry_date
      FROM attendance_record ar
      JOIN employment_contract ec
        ON ec.id = ar.employment_contract_id
       AND ec.legal_entity_id = ar.legal_entity_id
       AND ec.effective_from <= ar.entry_date
       AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
     WHERE ar.legal_entity_id = $1
       AND ($2::text[] IS NULL OR ar.person_id = ANY($2::text[]))
       AND ($3::date IS NULL OR ar.entry_date >= $3::date)
       AND ($4::date IS NULL OR ar.entry_date <= $4::date)
       AND ($5::text[] IS NULL OR ar.id = ANY($5::text[]))
       AND NOT ar.voided_by_reattribution
       AND ${payrollAttendedDayPredicate('ar')}
  )
  SELECT cd.legal_entity_id, cd.person_id,
         to_char(cd.entry_date, 'YYYY-MM-DD') AS entry_date,
         array_agg(DISTINCT lr.id ORDER BY lr.id) AS leave_request_ids,
         array_agg(DISTINCT lt.name_ar ORDER BY lt.name_ar) AS leave_type_names_ar,
         array_agg(DISTINCT ar.id ORDER BY ar.id) AS attendance_record_ids,
         array_agg(DISTINCT ar.employment_contract_id ORDER BY ar.employment_contract_id) AS attendance_contract_ids,
         array_agg(DISTINCT leave_contract.id ORDER BY leave_contract.id) AS leave_contract_ids,
         min(leave_contract.department_id) AS department_id,
         min(leave_contract.site_id) AS site_id
    FROM candidate_dates cd
    JOIN attendance_record ar
      ON ar.legal_entity_id = cd.legal_entity_id
     AND ar.person_id = cd.person_id
     AND ar.entry_date = cd.entry_date
     AND NOT ar.voided_by_reattribution
     AND ${payrollAttendedDayPredicate('ar')}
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
     AND ${leaveAttendanceConflictEligibleSql('lr', 'lt')}
    JOIN employment_contract leave_contract
      ON leave_contract.id = lr.employment_contract_id
     AND leave_contract.legal_entity_id = lr.legal_entity_id
     AND leave_contract.effective_from <= cd.entry_date
     AND (leave_contract.effective_to IS NULL OR cd.entry_date < leave_contract.effective_to)
    JOIN LATERAL (
      SELECT 1
        FROM rostering_day(ARRAY[leave_contract.id]::text[], cd.entry_date, cd.entry_date, 'payroll') leave_day
       WHERE leave_day.source <> 'none'
         AND leave_day.day_kind = 'work'
         AND leave_day.roster_seconds > 0
    ) leave_workday ON TRUE
   WHERE NOT EXISTS (
     SELECT 1
       FROM accounting_period protected_period
      WHERE protected_period.legal_entity_id = cd.legal_entity_id
        AND protected_period.year_month = to_char(cd.entry_date, 'YYYY-MM')
        AND protected_period.status IN ('proposed', 'closed')
        AND protected_period.department_id = ANY(ARRAY[
          ar.department_id, attendance_contract.department_id, leave_contract.department_id
        ]::text[])
   )
   GROUP BY cd.legal_entity_id, cd.person_id, cd.entry_date
   ORDER BY cd.person_id, cd.entry_date`

export async function sickAttendanceConflictDatesForApproval(
  tx: Tx,
  input: { legalEntityId: string; personId: string; employmentContractId: string; fromDate: string; toDate: string },
): Promise<string[]> {
  const { rows } = await tx.query<{ entry_date: string; attendance_contract_id: string }>(
    `SELECT DISTINCT to_char(ar.entry_date, 'YYYY-MM-DD') AS entry_date,
                     ar.employment_contract_id AS attendance_contract_id
       FROM attendance_record ar
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id
        AND ec.legal_entity_id = ar.legal_entity_id
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
      WHERE ar.legal_entity_id = $1
        AND ar.person_id = $2
        AND ar.entry_date BETWEEN $3::date AND $4::date
        AND NOT ar.voided_by_reattribution
        AND ${payrollAttendedDayPredicate('ar')}
      ORDER BY entry_date`,
    [input.legalEntityId, input.personId, input.fromDate, input.toDate],
  )
  if (rows.length === 0) return []
  const contractIds = [...new Set([
    input.employmentContractId,
    ...rows.map((row) => row.attendance_contract_id),
  ])]
  const verdicts = await fixedPayExemptVerdicts(contractIds, input.fromDate, input.toDate)
  return [...new Set(rows
    .filter((row) => verdicts.get(`${input.employmentContractId}|${row.entry_date}`)?.exempt !== true)
    .filter((row) => verdicts.get(`${row.attendance_contract_id}|${row.entry_date}`)?.exempt !== true)
    .map((row) => row.entry_date))].sort()
}

/** Conflict dates use the leave contract's payroll roster: rest/PH/unrostered dates are not leave days. */
export async function leaveAttendanceConflictDatesForApproval(
  tx: Tx,
  input: { legalEntityId: string; personId: string; employmentContractId: string; fromDate: string; toDate: string },
): Promise<string[]> {
  const attendanceDates = await sickAttendanceConflictDatesForApproval(tx, input)
  if (attendanceDates.length === 0) return []
  const attendanceDateSet = new Set(attendanceDates)
  const workLeaveDates = await rosterDays(
    [input.employmentContractId], input.fromDate, input.toDate, 'payroll', tx,
  )
  return workLeaveDates
    .filter((day) => day.source !== 'none' && day.day_kind === 'work' && day.roster_seconds > 0)
    .map((day) => day.date)
    .filter((date) => attendanceDateSet.has(date))
    .sort()
}

export async function refuseLeaveApprovalForAttendance(
  tx: Tx,
  input: {
    legalEntityId: string
    personId: string
    employmentContractId: string
    fromDate: string
    toDate: string
    leaveTypeNameAr: string
  },
): Promise<void> {
  // Approval and attendance writers share the person-arrival advisory lock. Payroll and
  // classification completion only measure live state and never acquire it, preserving the
  // global writer order (arrival before classification).
  await lockPersonSegments(tx, input.personId)
  const conflictingDates = await leaveAttendanceConflictDatesForApproval(tx, input)
  if (conflictingDates.length === 0) return
  throw new DomainError({
    code: DOMAIN_ERROR_CODES.SickLeaveAttendanceConflict,
    status: 409,
    messageAr:
      `لا يمكن اعتماد طلب «${input.leaveTypeNameAr}»: يوجد حضور مسجّل في الأيام ${conflictingDates.join('، ')}. ` +
      'إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب، ثم أعد المحاولة. ' +
      'أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
    messageEn:
      `The ${input.leaveTypeNameAr} request cannot be approved because payroll-effective attendance exists on ${conflictingDates.join(', ')}. ` +
      'If attendance is incorrect, reduce payable hours in the monthly attendance grid with a recorded reason before retrying. ' +
      'If the employee worked, correct the approved leave on the Leave Requests and Balances screen using “Correct Approved Leave” (requires a second user’s approval).',
    details: { person_id: input.personId, conflicting_dates: conflictingDates },
  })
}

/** Backward-compatible import for the original G-93 approval seam. */
export const refuseSickLeaveApprovalForAttendance = refuseLeaveApprovalForAttendance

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
  // This is intentionally a read-only measurement. Attendance writers already own the
  // arrival lock and classification may own its own lock; taking the arrival lock here would
  // reverse the global arrival → classification order and can deadlock re-pair against drain.
  const { rows } = await tx.query<ConflictRow>(LIVE_CONFLICT_MEASURE_SQL, [
    input.legalEntityId,
    personIds,
    input.fromDate ?? null,
    input.toDate ?? null,
    recordIds,
  ])
  if (rows.length === 0) return new Map()

  // Both the attendance pay and the leave line are suppressed for fixed-pay exempt dates.
  // A finding exists only if the same person-day can contribute both lines. Batch contracts
  // per measured date so the effective exemption is judged with the canonical dated rule.
  const contractIdsByDate = new Map<string, Set<string>>()
  for (const row of rows) {
    const ids = contractIdsByDate.get(row.entry_date) ?? new Set<string>()
    row.attendance_contract_ids.forEach((id) => ids.add(id))
    row.leave_contract_ids.forEach((id) => ids.add(id))
    contractIdsByDate.set(row.entry_date, ids)
  }
  const exemptByContractDate = new Map<string, boolean>()
  for (const [date, ids] of contractIdsByDate) {
    const verdicts = await fixedPayExemptVerdicts([...ids], date, date)
    for (const [key, verdict] of verdicts) exemptByContractDate.set(key, verdict.exempt)
  }
  const priceableRows = rows.filter((row) => hasNonExemptPayableComponents(
    row.attendance_contract_ids,
    row.leave_contract_ids,
    row.entry_date,
    exemptByContractDate,
  ))
  if (priceableRows.length === 0) return new Map()

  const { rows: entities } = await tx.query<{ code: string }>(
    'SELECT code FROM legal_entity WHERE id = $1',
    [input.legalEntityId],
  )
  const entityCode = entities[0]?.code
  if (!entityCode) throw new Error(`sick leave attendance conflict: missing legal entity ${input.legalEntityId}`)
  const resolved = await resolveQueueSlaForEntity(entityCode, LEAVE_ATTENDANCE_CONFLICT_KIND)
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

  const items: QueueItemWrite<'sick_leave_attendance_conflict'>[] = priceableRows.map((row) => ({
    kind: LEAVE_ATTENDANCE_CONFLICT_KIND,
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
      leave_type_names_ar: row.leave_type_names_ar,
      attendance_record_ids: row.attendance_record_ids,
      attendance_contract_ids: row.attendance_contract_ids,
      resolution_instruction_ar:
        `يوجد حضور مسجّل في ${row.entry_date} خلال إجازة «${row.leave_type_names_ar.join('، ')}» معتمدة. ` +
        'إذا كان الحضور غير صحيح، فخفّض ساعات الأجر من شاشة «شبكة الدوام الشهرية» مع تسجيل السبب؛ يعيد النظام قياس البند. ' +
        'أمّا إذا كان الموظف قد عمل فعلاً، فصحّح الإجازة المعتمدة من شاشة «طلبات الإجازات والأرصدة» ← «تصحيح إجازة معتمدة» (يتطلب موافقة مستخدم ثانٍ).',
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
    [input.legalEntityId, LEAVE_ATTENDANCE_CONFLICT_KIND, JSON.stringify(priceableRows.map((row) => ({
      person_id: row.person_id,
      entry_date: row.entry_date,
    })))],
  )
  const conflictsByPerson = new Map<string, SickLeaveAttendanceConflict[]>()
  for (const row of priceableRows) {
    const queueItemIds = openItems
      .filter((item) => item.person_id === row.person_id && item.entry_date === row.entry_date)
      .map((item) => item.id)
    const conflict: SickLeaveAttendanceConflict = {
      personId: row.person_id,
      entryDate: row.entry_date,
      queueItemIds,
      leaveRequestIds: row.leave_request_ids,
      leaveTypeNamesAr: row.leave_type_names_ar,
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
  const { rows } = await tx.query<{ attendance_contract_id: string; leave_contract_id: string }>(
    `SELECT DISTINCT ar.employment_contract_id AS attendance_contract_id,
                     leave_contract.id AS leave_contract_id
       FROM leave_request lr
       JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.legal_entity_id = lr.legal_entity_id
       JOIN attendance_record ar
         ON ar.legal_entity_id = lr.legal_entity_id
        AND ar.person_id = lr.person_id
        AND ar.entry_date = $3::date
        AND NOT ar.voided_by_reattribution
        AND ${payrollAttendedDayPredicate('ar')}
       JOIN employment_contract ec
         ON ec.id = ar.employment_contract_id
        AND ec.legal_entity_id = ar.legal_entity_id
        AND ec.effective_from <= ar.entry_date
        AND (ec.effective_to IS NULL OR ar.entry_date < ec.effective_to)
       JOIN employment_contract leave_contract
         ON leave_contract.id = lr.employment_contract_id
        AND leave_contract.legal_entity_id = lr.legal_entity_id
        AND leave_contract.effective_from <= ar.entry_date
        AND (leave_contract.effective_to IS NULL OR ar.entry_date < leave_contract.effective_to)
       JOIN LATERAL (
         SELECT 1
           FROM rostering_day(ARRAY[leave_contract.id]::text[], ar.entry_date, ar.entry_date, 'payroll') leave_day
          WHERE leave_day.source <> 'none'
            AND leave_day.day_kind = 'work'
            AND leave_day.roster_seconds > 0
       ) leave_workday ON TRUE
      WHERE lr.legal_entity_id = $1
        AND lr.person_id = $2
        AND lr.status = 'approved'
        AND ${leaveAttendanceConflictEligibleSql('lr', 'lt')}
        AND lr.from_date <= ar.entry_date
        AND lr.to_date >= ar.entry_date`,
    [legalEntityId, personId, entryDate],
  )
  if (rows.length === 0) return false
  const contractIds = [...new Set(rows.flatMap((row) => [row.attendance_contract_id, row.leave_contract_id]))]
  const verdicts = await fixedPayExemptVerdicts(contractIds, entryDate, entryDate)
  const attendanceContractIds = new Set(rows.map((row) => row.attendance_contract_id))
  const leaveContractIds = new Set(rows.map((row) => row.leave_contract_id))
  return hasNonExemptPayableComponents(
    attendanceContractIds, leaveContractIds, entryDate,
    new Map([...verdicts].map(([key, verdict]) => [key, verdict.exempt])),
  )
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
      note: `أُعيد قياس الحضور والإجازة في ${entryDate} ولم يعد يوجد أجر حضور متعارض بعد تصحيح الدوام.`,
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
