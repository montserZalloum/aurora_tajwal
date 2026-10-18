import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  SameActor,
  type CreateLeaveCorrectionInput,
  type DecideLeaveCorrectionInput,
  type LeaveCorrectionRow,
  type LeaveCorrectionPreview,
  type LeaveCorrectionTierImpact,
  type LeaveCorrectionQueueItem,
  type LeaveCorrectionsQuery,
  type LeaveCorrectionsResponse,
} from '@tajwal/contracts'
import { effectiveIdentities } from '../../../kernel/iam/index.js'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { onCommit, withTransaction, type Tx } from '../../../platform/db/tx.js'
import { today } from '../../../platform/time.js'
import {
  classificationRequestHooks,
  enqueueClassificationRequestScopes,
  lockPersonSegments,
  recheckQueueItems,
} from '../../../operations/attendance/index.js'
import { rosterDays } from '../../../operations/rostering/index.js'
import { addYears, dateRange, insertBalanceMovement } from './leave-support.js'
import { createLeaveRequestService } from './requests.service.js'
import {
  LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND,
  sickAttendanceConflictDatesForApproval,
} from '../sick-leave-attendance-conflict.js'
import { lockPayrollInputChangeSubjects, markPayrollRunsForInputChange } from '../run/freshness.js'
import type { WriteContext } from '../../../platform/db/repository.js'

type CorrectionRange = { from_date: string; to_date: string }
type RequestForCorrection = {
  id: string
  legal_entity_id: string
  person_id: string
  employment_contract_id: string
  leave_type_id: string
  from_date: string
  to_date: string
  days: string
  entitlement_days_taken: string
  unpaid_days: string
  status: string
  document_key: string | null
  approved_by: string | null
  tier_applied: unknown[]
  root_leave_request_id: string | null
  direct_grant_days_credited: string
  decided_at: unknown
}
type CorrectionContext = WriteContext & { legalEntityId: string }
type CorrectionRead = {
  id: string
  legal_entity_id: string
  original_leave_request_id: string
  original_status: string
  kind: 'cancel' | 'replace'
  status: 'proposed' | 'approved' | 'rejected' | 'withdrawn'
  reason_code_id: string
  reason_name_ar: string
  note: string
  proposed_by: string
  proposed_at: unknown
  decided_by: string | null
  decided_at: unknown
  decision_note: string | null
  from_date: string
  to_date: string
  person_id: string
  employment_contract_id: string
  leave_type_id: string
  days: string
  entitlement_days_taken: string
  unpaid_days: string
  document_key: string | null
  approved_by: string | null
  tier_applied: unknown[]
  root_leave_request_id: string | null
  direct_grant_days_credited: string
  ranges: CorrectionRange[]
  replacement_request_ids: string[]
  later_tier_impacts: LeaveCorrectionTierImpact[]
  motivating_queue_items: LeaveCorrectionQueueItem[]
}

function correctionConflict(messageAr: string, messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 409,
    messageAr,
    messageEn,
    details,
  })
}

function correctionValidation(messageAr: string, messageEn: string, details: Record<string, unknown> = {}): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details,
  })
}

function instant(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  const parsed = new Date(String(value))
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString()
}

function negateDays(value: string): string {
  return value.startsWith('-') ? value.slice(1) : `-${value}`
}

function rowForWire(row: CorrectionRead): LeaveCorrectionRow {
  return {
    id: row.id,
    legal_entity_id: row.legal_entity_id,
    original_leave_request_id: row.original_leave_request_id,
    original_status: row.original_status as LeaveCorrectionRow['original_status'],
    kind: row.kind,
    status: row.status,
    reason_code_id: row.reason_code_id,
    reason_name_ar: row.reason_name_ar,
    note: row.note,
    proposed_by: row.proposed_by,
    proposed_at: instant(row.proposed_at),
    decided_by: row.decided_by,
    decided_at: row.decided_at === null ? null : instant(row.decided_at),
    decision_note: row.decision_note,
    ranges: row.ranges,
    replacement_request_ids: row.replacement_request_ids,
    later_tier_impacts: row.later_tier_impacts,
    motivating_queue_items: row.motivating_queue_items,
  }
}

async function readRequest(tx: Tx, id: string, entityId: string, forUpdate = false): Promise<RequestForCorrection> {
  const { rows } = await tx.query<RequestForCorrection>(
    `SELECT id, legal_entity_id, person_id, employment_contract_id, leave_type_id,
            from_date::text AS from_date, to_date::text AS to_date, days::text AS days,
            entitlement_days_taken::text AS entitlement_days_taken, unpaid_days::text AS unpaid_days,
            status, document_key, approved_by, tier_applied, root_leave_request_id,
            direct_grant_days_credited::text AS direct_grant_days_credited, decided_at
       FROM leave_request
      WHERE id = $1 AND legal_entity_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, entityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`leave request ${id} does not exist`)
  return row
}

async function readCorrection(tx: Tx, id: string, entityId: string, forUpdate = false): Promise<CorrectionRead> {
  const { rows } = await tx.query<CorrectionRead>(
    `SELECT lc.id, lc.legal_entity_id, lc.original_leave_request_id, lr.status AS original_status,
            lc.kind, lc.status, lc.reason_code_id, rc.name_ar AS reason_name_ar, lc.note,
            lc.proposed_by, lc.proposed_at, lc.decided_by, lc.decided_at, lc.decision_note,
            lr.from_date::text AS from_date, lr.to_date::text AS to_date, lr.person_id,
            lr.employment_contract_id, lr.leave_type_id, lr.days::text AS days,
            lr.entitlement_days_taken::text AS entitlement_days_taken,
            lr.unpaid_days::text AS unpaid_days, lr.document_key, lr.approved_by,
            lr.tier_applied, lr.root_leave_request_id,
            lr.direct_grant_days_credited::text AS direct_grant_days_credited,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'from_date', cr.from_date::text, 'to_date', cr.to_date::text
            ) ORDER BY cr.ordinal) FROM leave_correction_range cr WHERE cr.correction_id = lc.id), '[]'::jsonb) AS ranges,
            COALESCE((SELECT array_agg(replacement.id ORDER BY replacement.from_date, replacement.id)
                        FROM leave_request replacement WHERE replacement.created_by_correction_id = lc.id), '{}'::text[]) AS replacement_request_ids,
            COALESCE(lc.later_tier_impacts, '[]'::jsonb) AS later_tier_impacts,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'review_queue_item_id', lqi.review_queue_item_id,
              'date', lqi.date::text,
              'kind', q.kind,
              'status', q.status
            ) ORDER BY lqi.date, lqi.review_queue_item_id)
              FROM leave_correction_queue_item lqi
              JOIN review_queue_item q ON q.id = lqi.review_queue_item_id
             WHERE lqi.leave_correction_id = lc.id), '[]'::jsonb) AS motivating_queue_items
       FROM leave_correction lc
       JOIN leave_request lr ON lr.id = lc.original_leave_request_id
       JOIN reason_code rc ON rc.id = lc.reason_code_id
      WHERE lc.id = $1 AND lc.legal_entity_id = $2${forUpdate ? ' FOR UPDATE OF lc' : ''}`,
    [id, entityId],
  )
  const row = rows[0]
  if (!row) throw new Error(`leave correction ${id} does not exist`)
  return row
}

async function affectedContractIds(
  tx: Tx,
  entityId: string,
  personId: string,
  from: string,
  to: string,
  originalContractId: string,
): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM (
       SELECT DISTINCT ec.id
         FROM employment_contract ec
        WHERE ec.legal_entity_id = $1 AND ec.person_id = $2
          AND ec.effective_from <= $4::date
          AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
       UNION
       SELECT ec.id FROM employment_contract ec
        WHERE ec.id = $5 AND ec.legal_entity_id = $1 AND ec.person_id = $2
     ) affected
      ORDER BY id`,
    [entityId, personId, from, to, originalContractId],
  )
  return [...new Set(rows.map((row) => row.id))]
}

async function guardChangedDatePeriods(tx: Tx, entityId: string, contractIds: readonly string[], changedDates: readonly string[]): Promise<void> {
  if (changedDates.length === 0 || contractIds.length === 0) return
  const { rows } = await tx.query<{
    id: string
    year_month: string
    status: 'proposed' | 'closed'
  }>(
    `WITH changed_dates AS MATERIALIZED (
       SELECT DISTINCT changed_date::date AS changed_date
         FROM unnest($3::text[]) AS input(changed_date)
     )
     SELECT DISTINCT ap.id, trim(ap.year_month) AS year_month, ap.status,
            CASE ap.status WHEN 'proposed' THEN 0 ELSE 1 END AS status_priority
       FROM changed_dates changed
       JOIN employment_contract ec
         ON ec.legal_entity_id = $1
        AND ec.id = ANY($2::text[])
        AND ec.department_id IS NOT NULL
        AND ec.effective_from <= changed.changed_date
        AND (ec.effective_to IS NULL OR changed.changed_date < ec.effective_to)
       JOIN accounting_period ap
         ON ap.legal_entity_id = $1
        AND ap.department_id = ec.department_id
        AND trim(ap.year_month) = to_char(changed.changed_date, 'YYYY-MM')
        AND ap.status IN ('proposed', 'closed')
      ORDER BY year_month, status_priority, ap.id
      LIMIT 1`,
    [entityId, [...contractIds], [...changedDates]],
  )
  const first = rows[0]
  if (!first) return
  const proposed = first.status === 'proposed'
  throw new DomainError({
    code: proposed ? DOMAIN_ERROR_CODES.PeriodProposed : DOMAIN_ERROR_CODES.PeriodClosed,
    status: 409,
    messageAr: proposed
      ? `لا يمكن حذف أيام الإجازة من الفترة ${first.year_month} لأنها مقترحة للإقفال. اسحب اقتراح الإقفال ثم أعد المحاولة.`
      : `لا يمكن حذف أيام الإجازة من الفترة ${first.year_month} لأنها مقفلة. اطلب من المحاسبة إعادة فتح الفترة ثم أعد المحاولة.`,
    messageEn: proposed
      ? `leave days in ${first.year_month} cannot be removed while the close proposal is active; withdraw the proposal and retry`
      : `leave days in ${first.year_month} cannot be removed while it is closed; request that the month be reopened and retry`,
    details: { period_id: first.id, year_month: first.year_month, status: first.status },
  })
}

async function validateReason(tx: Tx, entityId: string, reasonCodeId: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM reason_code
      WHERE id = $1 AND legal_entity_id = $2 AND domain = 'leave_correction'
        AND retired_at IS NULL AND requires_note`,
    [reasonCodeId, entityId],
  )
  if (!rows[0]) {
    throw correctionValidation(
      'اختر سبباً فعالاً لتصحيح الإجازة مع كتابة ملاحظة توضح أن الموظف عمل',
      'choose an active employee-worked leave-correction reason and provide its note',
      { reason_code_id: reasonCodeId },
    )
  }
}

function removedDatesForCorrection(
  request: RequestForCorrection,
  kind: 'cancel' | 'replace',
  ranges: readonly CorrectionRange[],
): string[] {
  const originalDates = dateRange(request.from_date, request.to_date)
  const originalSet = new Set(originalDates)
  const retainedDates = ranges.flatMap((range) => dateRange(range.from_date, range.to_date))
  const retainedSet = new Set(retainedDates)
  for (const range of ranges) {
    if (range.from_date < request.from_date || range.to_date > request.to_date) {
      throw correctionValidation(
        'يجب أن تقع فترات الإجازة المحتفظ بها داخل الفترة المعتمدة الأصلية',
        'replacement ranges must stay inside the original approved date range',
        { original_from: request.from_date, original_to: request.to_date, range },
      )
    }
    if (range.to_date < range.from_date) {
      throw correctionValidation('تاريخ نهاية الفترة يسبق بدايتها', 'replacement range ends before it starts', { range })
    }
  }
  if (retainedDates.some((date) => !originalSet.has(date)) || retainedSet.size !== retainedDates.length) {
    throw correctionValidation('يجب أن تكون الفترات مرتبة وغير متداخلة داخل الإجازة الأصلية', 'replacement ranges must be sorted and non-overlapping')
  }
  if (kind === 'replace' && ranges.length === 0) {
    throw correctionValidation('احتفظ بيوم أو أكثر من الإجازة أو اختر إلغاء الإجازة كاملة', 'replacement requires at least one retained range')
  }
  if (kind === 'cancel' && ranges.length !== 0) {
    throw correctionValidation('إلغاء الإجازة كاملة لا يتضمن فترات محتفظاً بها', 'cancel corrections cannot retain date ranges')
  }

  const removedDates = originalDates.filter((date) => !retainedSet.has(date))
  if (removedDates.length === 0) {
    throw correctionValidation('يجب إزالة يوم حضور واحد على الأقل لأن سبب التصحيح هو عمل الموظف', 'at least one removed date must have positive payroll attendance')
  }
  return removedDates
}

async function validateRangesAndAttendance(
  tx: Tx,
  request: RequestForCorrection,
  kind: 'cancel' | 'replace',
  ranges: readonly CorrectionRange[],
): Promise<{ removedDates: string[]; attendedDates: string[] }> {
  const removedDates = removedDatesForCorrection(request, kind, ranges)
  const retainedDates = ranges.flatMap((range) => dateRange(range.from_date, range.to_date))
  const attendedDates = await sickAttendanceConflictDatesForApproval(tx, {
    legalEntityId: request.legal_entity_id,
    personId: request.person_id,
    employmentContractId: request.employment_contract_id,
    fromDate: request.from_date,
    toDate: request.to_date,
  })
  const attended = new Set(attendedDates)
  const retainedAttendance = retainedDates.filter((date) => attended.has(date))
  if (retainedAttendance.length > 0) {
    throw correctionConflict(
      `لا يمكن الاحتفاظ بإجازة على أيام حضور مسجّل: ${retainedAttendance.join('، ')}`,
      `replacement ranges cannot retain dates with positive payroll attendance: ${retainedAttendance.join(', ')}`,
      { attended_dates: retainedAttendance },
    )
  }
  const roster = await rosterDays([request.employment_contract_id], request.from_date, request.to_date, 'payroll', tx)
  const rosterByDate = new Map(roster.map((day) => [day.date, day]))
  const removedNotExplained = removedDates.filter((date) => {
    if (attended.has(date)) return false
    const day = rosterByDate.get(date)
    return Boolean(day && day.source !== 'none' && day.day_kind === 'work' && day.roster_seconds > 0)
  })
  if (removedNotExplained.length > 0) {
    throw correctionValidation(
      `كل يوم محذوف يجب أن يكون يوم حضور مثبتاً أو يوماً غير عامل؛ الأيام غير المفسرة: ${removedNotExplained.join('، ')}`,
      `each removed date must be positively attended or non-working; unexplained working dates: ${removedNotExplained.join(', ')}`,
      { unexplained_dates: removedNotExplained },
    )
  }
  if (!removedDates.some((date) => attended.has(date))) {
    throw correctionValidation('يجب أن يتضمن التصحيح يوماً واحداً على الأقل عليه حضور مثبت', 'at least one removed date must have positive payroll attendance')
  }
  return { removedDates, attendedDates }
}

function correctionLedgerConflict(messageAr: string, messageEn: string, requestId: string): DomainError {
  return correctionConflict(messageAr, messageEn, { leave_request_id: requestId, reconciliation_required: true })
}

/** Reject ambiguous 1298 backfills before either proposing or appending any reversal. */
async function validateOriginalMovements(tx: Tx, request: RequestForCorrection): Promise<void> {
  const rootId = request.root_leave_request_id ?? request.id
  const { rows } = await tx.query<{
    id: string
    source: 'request' | 'adjustment'
    taken: string
    unpaid_days: string
    adjusted: string
    leave_request_id: string | null
    leave_event_id: string | null
  }>(
    `SELECT id, source, taken::text AS taken, unpaid_days::text AS unpaid_days,
            adjusted::text AS adjusted, leave_request_id, leave_event_id
       FROM leave_balance
      WHERE legal_entity_id = $1 AND person_id = $2 AND leave_type_id = $3
        AND source IN ('request', 'adjustment')
        AND reverses_leave_balance_id IS NULL
        AND (leave_request_id = $4 OR (
          leave_request_id IS NULL
          AND created_at >= $5::timestamptz
          AND created_at < $5::timestamptz + INTERVAL '1 millisecond'
        ))
      ORDER BY id`,
    [request.legal_entity_id, request.person_id, request.leave_type_id, request.id, request.decided_at],
  )
  const debits = rows.filter((row) => row.source === 'request')
  const requestDebit = debits.length === 1 ? debits[0] : null
  if (!requestDebit || requestDebit.leave_request_id !== request.id
      || Number(requestDebit.taken) !== Number(request.entitlement_days_taken)
      || Number(requestDebit.unpaid_days) !== Number(request.unpaid_days)) {
    throw correctionLedgerConflict(
      'لا يمكن تصحيح الإجازة: حركة رصيد الخصم غير مرتبطة أو ملتبسة. اطلب تسوية دفتر الرصيد التاريخي أولاً.',
      'the original request debit is missing, unlinked, or ambiguous; reconcile the historical leave ledger before correction',
      request.id,
    )
  }
  if (Number(request.direct_grant_days_credited) > 0) {
    const grants = rows.filter((row) => row.source === 'adjustment' && Number(row.adjusted) > 0)
    const grant = grants.length === 1 ? grants[0] : null
    if (!grant || grant.leave_request_id !== request.id || grant.leave_event_id !== rootId
        || Number(grant.adjusted) !== Number(request.direct_grant_days_credited)) {
      throw correctionLedgerConflict(
        'لا يمكن تصحيح هذه الإجازة: حركة المنحة المباشرة غير مرتبطة أو ملتبسة. اطلب تسوية المنحة ودفتر الرصيد أولاً.',
        'the original direct-grant credit is missing, unlinked, or ambiguous; reconcile the grant ledger before correction',
        request.id,
      )
    }
  }
}

type TierSnapshotDay = { day_counter?: unknown; pay_percentage?: unknown; pct?: unknown; condition_kind?: unknown }
type TierScheduleRow = { from_day: number; to_day: number | null; pay_percentage: string; condition_kind: string }

function contractYearStartFor(anchor: string, date: string): string {
  let start = anchor
  while (addYears(start, 1) <= date) start = addYears(start, 1)
  return start
}

function pctAtCounter(schedule: readonly TierScheduleRow[], counter: number): string {
  return schedule.find((tier) => counter >= tier.from_day && (tier.to_day === null || counter <= tier.to_day))?.pay_percentage ?? '0.00'
}

/** Preview the counter shift without modifying any later approved PD-698 snapshot. */
async function laterTierImpacts(
  tx: Tx,
  request: RequestForCorrection,
  retainedRanges: readonly CorrectionRange[],
): Promise<LeaveCorrectionTierImpact[]> {
  const { rows: windowRows } = await tx.query<{ window_kind: string }>(
    'SELECT window_kind FROM leave_accrual_window WHERE leave_type_id = $1',
    [request.leave_type_id],
  )
  if (windowRows[0]?.window_kind !== 'per_contract_year') return []

  const { rows: anchors } = await tx.query<{ anchor: string | null }>(
    `SELECT contract_year_anchor::text AS anchor FROM leave_balance
      WHERE person_id = $1 AND leave_type_id = $2 AND reverses_leave_balance_id IS NULL
      ORDER BY as_of DESC, created_at DESC LIMIT 1`,
    [request.person_id, request.leave_type_id],
  )
  const { rows: contracts } = await tx.query<{ effective_from: string }>(
    'SELECT effective_from::text AS effective_from FROM employment_contract WHERE id = $1',
    [request.employment_contract_id],
  )
  const anchor = anchors[0]?.anchor ?? contracts[0]?.effective_from ?? request.from_date
  const yearFrom = contractYearStartFor(anchor, request.from_date)
  const yearTo = addYears(yearFrom, 1)
  const { rows: later } = await tx.query<{
    id: string
    from_date: string
    to_date: string
    days: string
    old_prior_days: string
    tier_applied: TierSnapshotDay[]
  }>(
    `SELECT later.id, later.from_date::text AS from_date, later.to_date::text AS to_date,
            later.days::text AS days, later.tier_applied,
            COALESCE((
              SELECT SUM(prior.days) FROM leave_request prior
               WHERE prior.person_id = later.person_id AND prior.leave_type_id = later.leave_type_id
                 AND prior.status = 'approved' AND prior.from_date < later.from_date
                 AND prior.from_date >= $3::date AND prior.from_date < $4::date
            ), 0)::text AS old_prior_days
       FROM leave_request later
      WHERE later.person_id = $1 AND later.leave_type_id = $2 AND later.status = 'approved'
        AND later.from_date > $5::date AND later.from_date >= $3::date AND later.from_date < $4::date
      ORDER BY later.from_date, later.id`,
    [request.person_id, request.leave_type_id, yearFrom, yearTo, request.from_date],
  )
  const impacts: LeaveCorrectionTierImpact[] = []
  const schedules = new Map<string, TierScheduleRow[]>()
  for (const candidate of later) {
    const oldPrior = Number(candidate.old_prior_days)
    const retainedBeforeLater = retainedRanges
      .filter((range) => range.from_date < candidate.from_date)
      .reduce((sum, range) => sum + dateRange(range.from_date, range.to_date).length, 0)
    const oldPriorWhole = Math.floor(oldPrior)
    const newPriorWhole = Math.floor(oldPrior - Number(request.days) + retainedBeforeLater)
    const shift = oldPriorWhole - newPriorWhole
    if (shift <= 0) continue

    const days = Array.isArray(candidate.tier_applied) ? candidate.tier_applied : []
    const oldCounters = days.map((day) => Number(day.day_counter)).filter(Number.isFinite)
    const oldFrom = oldCounters.length ? Math.min(...oldCounters) : oldPriorWhole + 1
    const oldTo = oldCounters.length ? Math.max(...oldCounters) : oldFrom + dateRange(candidate.from_date, candidate.to_date).length - 1
    const newFrom = oldFrom - shift
    const newTo = oldTo - shift
    const conditionKinds = [...new Set(days.map((day) => typeof day.condition_kind === 'string' ? day.condition_kind : 'none'))]
    const missingSchedules = conditionKinds.filter((condition) => !schedules.has(condition))
    if (missingSchedules.length) {
      const { rows } = await tx.query<TierScheduleRow>(
        `SELECT from_day, to_day, pay_percentage::text AS pay_percentage, condition_kind
           FROM leave_tier WHERE leave_type_id = $1 AND archived_at IS NULL
             AND condition_kind = ANY($2::text[]) ORDER BY condition_kind, from_day`,
        [request.leave_type_id, missingSchedules],
      )
      for (const condition of missingSchedules) schedules.set(condition, rows.filter((row) => row.condition_kind === condition))
    }
    const percentageWouldChange = days.some((day) => {
      const oldCounter = Number(day.day_counter)
      if (!Number.isFinite(oldCounter)) return false
      const condition = typeof day.condition_kind === 'string' ? day.condition_kind : 'none'
      const oldPct = String(day.pay_percentage ?? day.pct ?? '0.00')
      const nextPct = pctAtCounter(schedules.get(condition) ?? [], oldCounter - shift)
      return Number(oldPct) !== Number(nextPct)
    })
    impacts.push({
      request_id: candidate.id,
      from_date: candidate.from_date,
      to_date: candidate.to_date,
      old_day_index_from: oldFrom,
      old_day_index_to: oldTo,
      new_day_index_from: newFrom,
      new_day_index_to: newTo,
      percentage_would_change: percentageWouldChange,
    })
  }
  return impacts
}

async function audit(
  ctx: WriteContext,
  legalEntityId: string,
  entityType: string,
  entityId: string,
  action: 'create' | 'update' | 'approve' | 'reject',
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
  reasonCodeId: string | null,
  reason: string,
): Promise<void> {
  await createAuditWriter().write({
    legalEntityId,
    actorId: ctx.actorId,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType,
    entityId,
    action,
    before,
    after,
    reason,
    reasonCodeId,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}

async function invalidatePayrollForLeaveCorrection(
  tx: Tx,
  input: {
    legalEntityId: string
    contractIds: readonly string[]
    changedDates: readonly string[]
    correctionId: string
    operation: 'cancel' | 'replace'
    actorId: string | null
  },
): Promise<void> {
  // Approval acquired the shared period → cycle → contract lock set before leave rows.
  // The helper repeats those locks re-entrantly while marking runs and never takes the
  // payroll start/compute subject advisory lock.
  const datesByMonth = new Map<string, string[]>()
  for (const date of input.changedDates) {
    const month = date.slice(0, 7)
    datesByMonth.set(month, [...(datesByMonth.get(month) ?? []), date])
  }
  for (const dates of datesByMonth.values()) {
    const ordered = [...dates].toSorted()
    await markPayrollRunsForInputChange(tx, {
      legalEntityId: input.legalEntityId,
      contractIds: input.contractIds,
      from: ordered[0]!,
      to: ordered.at(-1)!,
      source: {
        kind: 'leave_correction',
        id: input.correctionId,
        operation: input.operation,
      },
      actorId: input.actorId,
    })
  }
}

function monthsBetween(from: string, to: string): string[] {
  return [...new Set(dateRange(from, to).map((date) => date.slice(0, 7)))].sort()
}

function monthsForDates(dates: readonly string[]): string[] {
  return [...new Set(dates.map((date) => date.slice(0, 7)))].sort()
}

async function remeasureAfterCommit(
  legalEntityId: string,
  personId: string,
  from: string,
  to: string,
  changedMonths?: readonly string[],
): Promise<void> {
  for (const period of changedMonths ?? monthsBetween(from, to)) {
    await recheckQueueItems({
      kinds: [LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND],
      legalEntityId,
      personIds: [personId],
      period,
    })
  }
}

function correctionTransactionError(error: unknown): unknown {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  if (code !== '40P01' && code !== '55P03' && code !== '40001') return error
  console.error('leave correction transaction aborted', error)
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 503,
    messageAr: 'تعذر إكمال تصحيح الإجازة بسبب تعارض مؤقت. أعد المحاولة.',
    messageEn: 'Leave correction could not finish because of a temporary conflict. Retry the request.',
    details: { retryable: true },
  })
}

async function withCorrectionTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await withTransaction(work)
  } catch (error) {
    throw correctionTransactionError(error)
  }
}

async function reverseOriginalMovements(
  tx: Tx,
  request: RequestForCorrection,
  correctionId: string,
  reverseDirectGrant: boolean,
): Promise<void> {
  const { rows: originals } = await tx.query<{
    id: string
    legal_entity_id: string
    person_id: string
    leave_type_id: string
    as_of: string
    contract_year_anchor: string
    taken: string
    unpaid_days: string
    adjusted: string
    source: 'request' | 'adjustment'
    reason_code_id: string | null
  }>(
    `SELECT lb.id, lb.legal_entity_id, lb.person_id, lb.leave_type_id,
            lb.as_of::text AS as_of, lb.contract_year_anchor::text AS contract_year_anchor,
            lb.taken::text AS taken, lb.unpaid_days::text AS unpaid_days,
            lb.adjusted::text AS adjusted, lb.source, lb.reason_code_id
       FROM leave_balance lb
      WHERE lb.leave_request_id = $1 AND lb.source = 'request'
      ORDER BY lb.id FOR UPDATE`,
    [request.id],
  )
  if (originals.length === 0) {
    throw correctionConflict(
      'لا يمكن عكس حركة رصيد الإجازة؛ راجع دفتر الرصيد التاريخي قبل التصحيح',
      'the original leave balance movement is not linked; reconcile the historical ledger before correction',
      { leave_request_id: request.id },
    )
  }
  for (const original of originals) {
    const { rows: priorReversals } = await tx.query<{ id: string }>(
      'SELECT id FROM leave_balance WHERE reverses_leave_balance_id = $1 LIMIT 1',
      [original.id],
    )
    if (priorReversals[0]) {
      throw correctionConflict('حركة رصيد الإجازة سبق عكسها ولا يمكن عكسها مرة ثانية', 'the original leave balance movement was already reversed', { movement_id: original.id })
    }
    await insertBalanceMovement(tx, {
      id: ulid(),
      legalEntityId: original.legal_entity_id,
      personId: original.person_id,
      leaveTypeId: original.leave_type_id,
      asOf: today(),
      anchor: original.contract_year_anchor,
      accrued: '0',
      taken: negateDays(original.taken),
      unpaidDays: '0',
      unpaidDaysReversed: original.unpaid_days,
      adjusted: '0',
      source: 'request',
      reasonCodeId: null,
      leaveRequestId: request.id,
      leaveCorrectionId: correctionId,
      leaveEventId: request.root_leave_request_id ?? request.id,
      reversesLeaveBalanceId: original.id,
    })
  }

  if (!reverseDirectGrant) return
  const rootId = request.root_leave_request_id ?? request.id
  const { rows: grants } = await tx.query<{
    id: string
    legal_entity_id: string
    person_id: string
    leave_type_id: string
    contract_year_anchor: string
    adjusted: string
  }>(
    `SELECT credit.id, credit.legal_entity_id, credit.person_id, credit.leave_type_id,
            credit.contract_year_anchor::text AS contract_year_anchor, credit.adjusted::text AS adjusted
       FROM leave_balance credit
      WHERE credit.leave_event_id = $1 AND credit.source = 'adjustment' AND credit.adjusted > 0
        AND NOT EXISTS (
          SELECT 1 FROM leave_balance reversal WHERE reversal.reverses_leave_balance_id = credit.id
        )
      ORDER BY credit.id FOR UPDATE OF credit`,
    [rootId],
  )
  for (const grant of grants) {
    await insertBalanceMovement(tx, {
      id: ulid(),
      legalEntityId: grant.legal_entity_id,
      personId: grant.person_id,
      leaveTypeId: grant.leave_type_id,
      asOf: today(),
      anchor: grant.contract_year_anchor,
      accrued: '0',
      taken: '0',
      adjusted: negateDays(grant.adjusted),
      source: 'adjustment',
      reasonCodeId: null,
      leaveRequestId: request.id,
      leaveCorrectionId: correctionId,
      leaveEventId: rootId,
      reversesLeaveBalanceId: grant.id,
    })
  }
}

async function auditCorrectionMovements(tx: Tx, correctionId: string, ctx: CorrectionContext, reasonCodeId: string, note: string): Promise<void> {
  const { rows } = await tx.query<Record<string, unknown>>(
    `SELECT * FROM leave_balance WHERE leave_correction_id = $1 ORDER BY created_at, id`,
    [correctionId],
  )
  for (const row of rows) {
    await audit(ctx, String(row.legal_entity_id), 'leave_balance', String(row.id), 'create', null, row, reasonCodeId, note)
  }
}

async function validateCorrectionReasonCode(tx: Tx, id: string, entityId: string): Promise<void> {
  await validateReason(tx, entityId, id)
}

export type LeaveCorrectionServiceOptions = {
  remeasureAfterCommit?: typeof remeasureAfterCommit
}

export function createLeaveCorrectionService(options: LeaveCorrectionServiceOptions = {}) {
  const remeasure = options.remeasureAfterCommit ?? remeasureAfterCommit
  return {
    async preview(
      leaveRequestId: string,
      legalEntityId: string,
      draft?: { kind?: 'cancel' | 'replace'; ranges?: readonly CorrectionRange[] },
    ): Promise<LeaveCorrectionPreview> {
      return withTransaction(async (tx) => {
        const request = await readRequest(tx, leaveRequestId, legalEntityId)
        if (request.status !== 'approved') {
          throw correctionConflict('لا يمكن تصحيح إلا إجازة معتمدة', 'only an approved leave request can be corrected', { leave_request_id: leaveRequestId, status: request.status })
        }
        const attendedDates = await sickAttendanceConflictDatesForApproval(tx, {
          legalEntityId,
          personId: request.person_id,
          employmentContractId: request.employment_contract_id,
          fromDate: request.from_date,
          toDate: request.to_date,
        })
        const roster = await rosterDays([request.employment_contract_id], request.from_date, request.to_date, 'payroll', tx)
        const rosterByDate = new Map(roster.map((day) => [day.date, day]))
        const nonWorkingDates = dateRange(request.from_date, request.to_date).filter((date) => {
          const day = rosterByDate.get(date)
          return !day || day.source === 'none' || day.day_kind !== 'work' || day.roster_seconds === 0
        })
        const tierRanges = draft?.kind === 'replace' ? draft.ranges ?? [] : []
        const laterImpacts = draft?.kind ? await laterTierImpacts(tx, request, tierRanges) : []
        return { attended_dates: attendedDates, non_working_dates: nonWorkingDates, later_tier_impacts: laterImpacts }
      })
    },

    async list(scope: { legalEntityId: string }, query: LeaveCorrectionsQuery): Promise<LeaveCorrectionsResponse> {
      const pool = appPool()
      const offset = (query.page - 1) * query.limit
      const { rows } = await pool.query<CorrectionRead>(
        `SELECT lc.id, lc.legal_entity_id, lc.original_leave_request_id, lr.status AS original_status,
                lc.kind, lc.status, lc.reason_code_id, rc.name_ar AS reason_name_ar, lc.note,
                lc.proposed_by, lc.proposed_at, lc.decided_by, lc.decided_at, lc.decision_note,
                lr.from_date::text AS from_date, lr.to_date::text AS to_date, lr.person_id,
                lr.employment_contract_id, lr.leave_type_id, lr.days::text AS days,
                lr.entitlement_days_taken::text AS entitlement_days_taken, lr.unpaid_days::text AS unpaid_days,
                lr.document_key, lr.approved_by, lr.tier_applied, lr.root_leave_request_id,
                lr.direct_grant_days_credited::text AS direct_grant_days_credited,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('from_date', cr.from_date::text, 'to_date', cr.to_date::text)
                           ORDER BY cr.ordinal) FROM leave_correction_range cr WHERE cr.correction_id = lc.id), '[]'::jsonb) AS ranges,
                COALESCE((SELECT array_agg(replacement.id ORDER BY replacement.from_date, replacement.id)
                           FROM leave_request replacement WHERE replacement.created_by_correction_id = lc.id), '{}'::text[]) AS replacement_request_ids,
                COALESCE(lc.later_tier_impacts, '[]'::jsonb) AS later_tier_impacts,
                COALESCE((SELECT jsonb_agg(jsonb_build_object(
                  'review_queue_item_id', lqi.review_queue_item_id,
                  'date', lqi.date::text,
                  'kind', q.kind,
                  'status', q.status
                ) ORDER BY lqi.date, lqi.review_queue_item_id)
                  FROM leave_correction_queue_item lqi
                  JOIN review_queue_item q ON q.id = lqi.review_queue_item_id
                 WHERE lqi.leave_correction_id = lc.id), '[]'::jsonb) AS motivating_queue_items
           FROM leave_correction lc
           JOIN leave_request lr ON lr.id = lc.original_leave_request_id
           JOIN reason_code rc ON rc.id = lc.reason_code_id
          WHERE lc.legal_entity_id = $1 AND lr.person_id = $2
          ORDER BY lc.proposed_at DESC, lc.id
          LIMIT $3 OFFSET $4`,
        [scope.legalEntityId, query.person, query.limit, offset],
      )
      const { rows: totals } = await pool.query<{ total_row_count: number; proposed_count: number; approved_count: number }>(
        `SELECT COUNT(*)::int AS total_row_count,
                COUNT(*) FILTER (WHERE lc.status = 'proposed')::int AS proposed_count,
                COUNT(*) FILTER (WHERE lc.status = 'approved')::int AS approved_count
           FROM leave_correction lc JOIN leave_request lr ON lr.id = lc.original_leave_request_id
          WHERE lc.legal_entity_id = $1 AND lr.person_id = $2`,
        [scope.legalEntityId, query.person],
      )
      const counts = totals[0] ?? { total_row_count: 0, proposed_count: 0, approved_count: 0 }
      return {
        rows: rows.map(rowForWire),
        total_row_count: counts.total_row_count,
        totals: { proposed_count: counts.proposed_count, approved_count: counts.approved_count },
      }
    },

    async propose(
      leaveRequestId: string,
      input: CreateLeaveCorrectionInput,
      ctx: CorrectionContext,
    ): Promise<{ correction: LeaveCorrectionRow }> {
      return await withCorrectionTransaction(async (tx) => {
        const initial = await readRequest(tx, leaveRequestId, ctx.legalEntityId)
        const changedDates = removedDatesForCorrection(initial, input.kind, input.ranges)
        await lockPersonSegments(tx, initial.person_id)
        const contracts = await affectedContractIds(tx, ctx.legalEntityId, initial.person_id, initial.from_date, initial.to_date, initial.employment_contract_id)
        await lockPayrollInputChangeSubjects(tx, {
          legalEntityId: ctx.legalEntityId,
          contractIds: contracts,
          from: initial.from_date,
          to: initial.to_date,
        })
        await guardChangedDatePeriods(tx, ctx.legalEntityId, contracts, changedDates)
        const request = await readRequest(tx, leaveRequestId, ctx.legalEntityId, true)
        if (request.status !== 'approved') {
          throw correctionConflict('لا يمكن تصحيح إلا إجازة معتمدة', 'only an approved leave request can be corrected', { leave_request_id: leaveRequestId, status: request.status })
        }
        await validateOriginalMovements(tx, request)
        await validateCorrectionReasonCode(tx, input.reason_code_id, ctx.legalEntityId)
        const { removedDates, attendedDates } = await validateRangesAndAttendance(tx, request, input.kind, input.ranges)
        const tierImpacts = await laterTierImpacts(tx, request, input.ranges)
        const { rows: existing } = await tx.query<{ id: string }>(
          `SELECT id FROM leave_correction WHERE original_leave_request_id = $1 AND status = 'proposed' LIMIT 1`,
          [leaveRequestId],
        )
        if (existing[0]) {
          throw correctionConflict('يوجد تصحيح قيد المراجعة لهذه الإجازة', 'a correction proposal is already pending for this leave', { correction_id: existing[0].id })
        }
        const id = ulid()
        const { rows } = await tx.query<Record<string, unknown>>(
          `INSERT INTO leave_correction
             (id, legal_entity_id, original_leave_request_id, kind, reason_code_id, note, proposed_by, later_tier_impacts)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING *`,
          [id, ctx.legalEntityId, leaveRequestId, input.kind, input.reason_code_id, input.note.trim(), ctx.actorId, JSON.stringify(tierImpacts)],
        )
        for (const [index, range] of input.ranges.entries()) {
          await tx.query(
            `INSERT INTO leave_correction_range (correction_id, ordinal, from_date, to_date)
             VALUES ($1, $2, $3::date, $4::date)`,
            [id, index + 1, range.from_date, range.to_date],
          )
        }
        if (removedDates.length > 0) {
          await tx.query(
            `INSERT INTO leave_correction_queue_item (leave_correction_id, review_queue_item_id, date)
             SELECT $1, q.id, (q.subject_ref->>'entry_date')::date
               FROM review_queue_item q
              WHERE q.legal_entity_id = $2 AND q.kind = $3 AND q.person_id = $4
                AND q.status <> 'resolved' AND q.subject_ref->>'entry_date' = ANY($5::text[])
             ON CONFLICT DO NOTHING`,
            [id, ctx.legalEntityId, LEAVE_ATTENDANCE_CONFLICT_QUEUE_KIND, request.person_id, removedDates],
          )
        }
        const after = rows[0]!
        await audit(ctx, ctx.legalEntityId, 'leave_correction', id, 'create', null, {
          ...after,
          ranges: input.ranges,
          later_tier_impacts: tierImpacts,
          removed_dates: removedDates,
          attended_removed_dates: attendedDates.filter((date) => removedDates.includes(date)),
        }, input.reason_code_id, input.note)
        const correction = await readCorrection(tx, id, ctx.legalEntityId)
        return { correction: rowForWire(correction) }
      })
    },

    async decide(
      correctionId: string,
      input: DecideLeaveCorrectionInput,
      ctx: CorrectionContext,
      decision: 'approve' | 'reject' | 'withdraw',
    ): Promise<{ correction: LeaveCorrectionRow }> {
      const result = await withCorrectionTransaction(async (tx) => {
        const initial = await readCorrection(tx, correctionId, ctx.legalEntityId)
        await lockPersonSegments(tx, initial.person_id)
        const contracts = await affectedContractIds(tx, ctx.legalEntityId, initial.person_id, initial.from_date, initial.to_date, initial.employment_contract_id)
        const changedDates = decision === 'approve'
          ? removedDatesForCorrection(initial, initial.kind, initial.ranges)
          : []
        if (decision === 'approve') {
          await lockPayrollInputChangeSubjects(tx, {
            legalEntityId: ctx.legalEntityId,
            contractIds: contracts,
            from: initial.from_date,
            to: initial.to_date,
          })
          await guardChangedDatePeriods(tx, ctx.legalEntityId, contracts, changedDates)
        }
        const original = await readRequest(tx, initial.original_leave_request_id, ctx.legalEntityId, true)
        const correction = await readCorrection(tx, correctionId, ctx.legalEntityId, true)
        if (correction.status !== 'proposed') {
          throw correctionConflict(
            'تم البت في طلب التصحيح مسبقاً ولا يمكن تطبيقه مرة أخرى',
            'leave correction has already been decided and cannot be applied again',
            { correction_id: correctionId, status: correction.status },
          )
        }
        if (decision === 'withdraw') {
          const proposerIdentities = await effectiveIdentities(tx, ctx.actorId, today())
          if (!proposerIdentities.has(correction.proposed_by)) {
            throw correctionConflict('لا يمكن سحب تصحيح اقترحه مستخدم آخر', 'only the proposer or their effective delegated identity may withdraw this correction')
          }
        } else {
          const approverIdentities = await effectiveIdentities(tx, ctx.actorId, today())
          if (approverIdentities.has(correction.proposed_by)) {
            throw new SameActor({ subjectId: correctionId, actorId: ctx.actorId })
          }
        }
        if (decision === 'approve') {
          if (original.status !== 'approved') {
            throw correctionConflict('لم تعد الإجازة الأصلية معتمدة؛ لا يمكن تطبيق هذا التصحيح', 'the original leave is no longer approved', { leave_request_id: original.id, status: original.status })
          }
          const ranges = correction.ranges
          await validateRangesAndAttendance(tx, original, correction.kind, ranges)
          await validateOriginalMovements(tx, original)
          const tierImpacts = await laterTierImpacts(tx, original, ranges)
          const rootId = original.root_leave_request_id ?? original.id
          const replacements = ranges.length
          const { rows: descendants } = await tx.query<{ id: string }>(
            `SELECT id FROM leave_request WHERE root_leave_request_id = $1 AND status = 'approved' AND id <> $2 LIMIT 1`,
            [rootId, original.id],
          )
          const hasOtherApprovedDescendant = descendants.length > 0
          const hasReplacement = replacements > 0

          await tx.query(
            `UPDATE leave_request SET status = 'superseded', superseded_by_correction_id = $2
              WHERE id = $1 AND status = 'approved'`,
            [original.id, correctionId],
          )
          await audit(ctx, ctx.legalEntityId, 'leave_request', original.id, 'update', original as unknown as Record<string, unknown>, {
            id: original.id, legal_entity_id: original.legal_entity_id, status: 'superseded',
            superseded_by_correction_id: correctionId,
          }, correction.reason_code_id, correction.note)

          await reverseOriginalMovements(
            tx,
            original,
            correctionId,
            !hasOtherApprovedDescendant && !hasReplacement,
          )

          const correctionWriteContext = { ...ctx, leaveCorrectionId: correctionId }
          const requestService = createLeaveRequestService()
          const firstTier = Array.isArray(original.tier_applied) && original.tier_applied.length > 0
            ? original.tier_applied[0] as Record<string, unknown>
            : null
          const conditionKind = typeof firstTier?.condition_kind === 'string' ? firstTier.condition_kind : null
          const replacementIds: string[] = []
          for (const range of ranges) {
            const days = `${dateRange(range.from_date, range.to_date).length}.00`
            const created = await requestService.create({
              person_id: original.person_id,
              employment_contract_id: original.employment_contract_id,
              leave_type_id: original.leave_type_id,
              from_date: range.from_date,
              to_date: range.to_date,
              days,
              document_key: original.document_key,
            }, ctx)
            const replacementId = created.request.id
            replacementIds.push(replacementId)
            await tx.query(
              `UPDATE leave_request
                  SET supersedes_leave_request_id = $2, created_by_correction_id = $3,
                      root_leave_request_id = $4
                WHERE id = $1`,
              [replacementId, original.id, correctionId, rootId],
            )
            await requestService.decide(replacementId, {
              note: correction.note,
              document_key: original.document_key,
              condition_kind: conditionKind,
            }, correctionWriteContext, 'approve')
          }

          const status = 'approved'
          const { rows: updated } = await tx.query<Record<string, unknown>>(
            `UPDATE leave_correction
                SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4,
                    later_tier_impacts = $5::jsonb
              WHERE id = $1 RETURNING *`,
            [correctionId, status, ctx.actorId, input.decision_note, JSON.stringify(tierImpacts)],
          )
          const after = updated[0]!
          await audit(ctx, ctx.legalEntityId, 'leave_correction', correctionId, 'approve', correction as unknown as Record<string, unknown>, {
            ...after,
            later_tier_impacts: tierImpacts,
          }, correction.reason_code_id, input.decision_note ?? correction.note)
          await auditCorrectionMovements(tx, correctionId, ctx, correction.reason_code_id, correction.note)

          for (const period of monthsForDates(changedDates)) {
            await enqueueClassificationRequestScopes(tx, contracts.map((contractId) => ({
              scopeKind: 'contract' as const,
              scopeRef: contractId,
              period,
            })), {
              sourceKind: 'manual',
              sourceRef: correctionId,
              actorId: ctx.actorId,
              legalEntityId: ctx.legalEntityId,
            })
          }
          onCommit(tx, () => { void classificationRequestHooks.run({ legalEntityId: ctx.legalEntityId }) })
          await invalidatePayrollForLeaveCorrection(tx, {
            legalEntityId: ctx.legalEntityId,
            contractIds: contracts,
            changedDates,
            correctionId,
            operation: correction.kind,
            actorId: ctx.actorId,
          })
          return {
            personId: original.person_id,
            from: original.from_date,
            to: original.to_date,
            changedMonths: monthsForDates(changedDates),
            correctionId,
            correction: rowForWire(await readCorrection(tx, correctionId, ctx.legalEntityId)),
          }
        }

        const status = decision === 'reject' ? 'rejected' : 'withdrawn'
        if (decision === 'reject' && original.status !== 'approved') {
          throw correctionConflict('الإجازة الأصلية لم تعد معتمدة', 'the original leave is no longer approved', { leave_request_id: original.id, status: original.status })
        }
        const { rows: updated } = await tx.query<Record<string, unknown>>(
          `UPDATE leave_correction SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4
            WHERE id = $1 RETURNING *`,
          [correctionId, status, ctx.actorId, input.decision_note],
        )
        const after = updated[0]!
        await audit(ctx, ctx.legalEntityId, 'leave_correction', correctionId, decision === 'reject' ? 'reject' : 'update', correction as unknown as Record<string, unknown>, after, correction.reason_code_id, input.decision_note ?? correction.note)
        return {
          personId: original.person_id,
          from: original.from_date,
          to: original.to_date,
          changedMonths: [] as string[],
          correctionId,
          correction: rowForWire(await readCorrection(tx, correctionId, ctx.legalEntityId)),
        }
      })
      let correction = result.correction
      if (result.correction.status === 'approved') {
        try {
          await remeasure(ctx.legalEntityId, result.personId, result.from, result.to, result.changedMonths)
          correction = await withTransaction((tx) => readCorrection(tx, result.correctionId, ctx.legalEntityId))
            .then(rowForWire)
        } catch (error) {
          console.error('leave correction committed; measured conflict recheck failed and hourly sweep will retry', {
            correction_id: result.correctionId,
            legal_entity_id: ctx.legalEntityId,
            person_id: result.personId,
            error,
          })
        }
      }
      return { correction }
    },
  }
}
