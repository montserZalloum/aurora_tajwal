import {
  DOMAIN_ERROR_CODES,
  DomainError,
  MANUAL_ENTRY_MAX_SECONDS,
  type ManualEntryInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { isClientFinalAttendanceDay } from '../../../kernel/approval/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { findFrozenPeriods } from '../../../platform/periods/frozen-periods.js'
import { composeFromTo } from '../offline/offline-capture.js'
import { assertContractInWriteScope } from '../write-scope.js'
import { effectiveSegmentPredicateForDay } from '../segments/effective-segments.js'

/**
 * The one read-only admissibility check for manual attendance writes (MA-1/MA-2).
 * Roster coverage is intentionally not a gate: out-of-roster records are retained and
 * flagged for the existing acceptance flow.
 *
 * Device-only checks do not apply here: duplicate-state collapse, noise-pair discard,
 * badge resolution, and punch-level device/geographic validation require device evidence.
 */
/**
 * The interval being written, as clocks — OR as already-composed instants.
 *
 * WS-D: the two spellings are here because a `starts_next_day` segment's clocks are NOT
 * relative to the day this check is about. `03:00 → 06:00` composed against 2026-07-08 is an
 * afternoon segment; the same clocks on the second half of a night shift are the small hours
 * of 2026-07-09. The caller that knows which one it meant (`composeSegmentInput`) passes the
 * instants it composed, and the clocks remain for the deprecated single-pair arm. Both paths
 * converge on the same `intervalOf` result, so the checks below have no second opinion.
 */
export type ManualWriteInterval = {
  in_at: string
  out_at: string
  /** WS-D: the composed instants, when the segment's day offset makes clocks ambiguous. */
  inAt?: string
  outAt?: string
  seconds?: number
}

export type ManualWriteInput = {
  contract_id: string
  entry_date: string
  mode: 'create' | 'adjust'
  record_id?: string
  interval?: ManualWriteInterval
  /** The requested total for a create, or the requested target for an adjustment. */
  seconds?: number
  reason_code_id?: string | null
  note?: string | null
  accepted_suggestion?: boolean
  /** Computed by the server from the issued reference slice, never trusted from a client. */
  stale_reference?: boolean
  /** Acceptance only has scope, effective-date, and period gates. */
  acceptance_only?: boolean
}

export type ManualWriteRefusal = {
  code: string
  status: 404 | 409 | 422
  message_ar: string
  message_en: string
  details?: Record<string, unknown>
}

/** A list is used by preview surfaces; writes throw only its first item. */
export type ManualWriteVerdict = readonly ManualWriteRefusal[]

type ContractRow = {
  id: string
  person_id: string
  effective_from: string
  effective_to: string | null
  status: string
  department_id: string | null
}

type ExistingDayRow = {
  id: string
  person_id: string
  version: number
  payable_seconds: number
}

type IntervalRow = {
  record_id: string | null
  contract_id: string
  in_at: Date
  out_at: Date
  /** The non-shell record owning this interval, when present; a retained shell leaves this null. */
  origin: string | null
}

type ReasonRow = { name_ar: string; requires_note: boolean }

function scopedNotFound(contractId: string): ManualWriteRefusal {
  return {
    code: 'OutOfScope',
    status: 404,
    message_ar: 'العقد غير موجود',
    message_en: 'the employment contract does not exist',
    details: { contract_id: contractId },
  }
}

function validationRefusal(
  field: string,
  messageAr: string,
  messageEn: string,
): ManualWriteRefusal {
  return {
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    message_ar: messageAr,
    message_en: messageEn,
    details: {
      field_errors: [{ path: [field], message_ar: messageAr, message_en: messageEn }],
    },
  }
}

function reasonRefusal(field: 'reason_code_id' | 'note', messageAr: string, messageEn: string): ManualWriteRefusal {
  return {
    code: DOMAIN_ERROR_CODES.ReasonRequired,
    status: 422,
    message_ar: messageAr,
    message_en: messageEn,
    details: {
      field_errors: [{ path: [field], message_ar: messageAr, message_en: messageEn }],
    },
  }
}

function sameContractDayRefusal(input: ManualWriteInput, row: ExistingDayRow): ManualWriteRefusal {
  return {
    code: DOMAIN_ERROR_CODES.AttendanceRecordExists,
    status: 409,
    message_ar: `يوجد سجل حضور بتاريخ ${input.entry_date} — افتح السجل لتعديله`,
    message_en: `attendance already exists on ${input.entry_date}; adjust the existing record`,
    details: {
      attendance_record_id: row.id,
      person_id: row.person_id,
      employment_contract_id: input.contract_id,
      entry_date: input.entry_date,
      version: row.version,
      payable_seconds: { seconds: row.payable_seconds },
    },
  }
}

function intervalOf(input: ManualWriteInput): { inAt: string; outAt: string; seconds: number } | null {
  if (!input.interval) return null
  // The caller that already resolved the segment's day offset hands over the instants it
  // composed (WS-D). Re-deriving them from the clocks here would be the second midnight
  // computation the house rule forbids, and on a `starts_next_day` segment it would be the
  // WRONG one — a `03:00` IN resolved against the roster day rather than the small hours it
  // was actually typed for.
  if (input.interval.inAt !== undefined && input.interval.outAt !== undefined) {
    return {
      inAt: input.interval.inAt,
      outAt: input.interval.outAt,
      seconds: input.interval.seconds ?? 0,
    }
  }
  const composed = composeFromTo(input.entry_date, input.interval.in_at, input.interval.out_at)
  return { inAt: composed.inAt, outAt: composed.outAt, seconds: composed.deviceSeconds }
}

/**
 * Run every applicable MA-1 check in order. A scope refusal ends the walk so a caller
 * cannot learn whether a foreign contract exists, is closed, or already has a record.
 */
export async function checkManualWrite(
  tx: Tx,
  scope: ScopeContext,
  input: ManualWriteInput,
): Promise<ManualWriteVerdict> {
  try {
    await assertContractInWriteScope(tx, scope, input.contract_id)
  } catch (error) {
    if (error instanceof Error && error.message === `employment contract ${input.contract_id} does not exist`) {
      return [scopedNotFound(input.contract_id)]
    }
    throw error
  }

  const legalEntityId = scope.principal.legalEntityId
  const { rows: contractRows } = await tx.query<ContractRow>(
    `SELECT id, person_id, effective_from::text AS effective_from,
            effective_to::text AS effective_to, status, department_id
       FROM employment_contract
      WHERE id = $1 AND legal_entity_id = $2`,
    [input.contract_id, legalEntityId],
  )
  const contract = contractRows[0]
  if (!contract) return [scopedNotFound(input.contract_id)]

  // PD-701: a completed client-final sheet owns the accepted attendance values. Refuse at
  // the shared admissibility check so cell, paste, manual, adjustment and acceptance paths
  // stop before writing a segment, record, adjustment or audit event.
  if (contract.department_id && await isClientFinalAttendanceDay(tx, {
    legalEntityId,
    departmentId: contract.department_id,
    date: input.entry_date,
  })) {
    return [{
      code: DOMAIN_ERROR_CODES.DailySheetImmutable,
      status: 409,
      message_ar: 'اعتمد العميل هذا الكشف نهائياً، ولا يمكن تعديل بيانات الحضور بعد الاعتماد.',
      message_en: 'attendance is immutable after final client approval',
      details: { department_id: contract.department_id, date: input.entry_date },
    }]
  }

  const refusals: ManualWriteRefusal[] = []
  const effective =
    contract.effective_from <= input.entry_date &&
    (contract.effective_to === null || input.entry_date < contract.effective_to) &&
    contract.status !== 'suspended'
  if (!effective) {
    refusals.push({
      code: DOMAIN_ERROR_CODES.ContractNotEffective,
      status: 422,
      message_ar: 'العقد غير ساري في هذا التاريخ أو معلّق',
      message_en: 'the contract is not effective on this date or is suspended',
      details: {
        contract_id: contract.id,
        entry_date: input.entry_date,
        effective_from: contract.effective_from,
        effective_to: contract.effective_to,
        status: contract.status,
      },
    })
  }

  const [frozen] = await findFrozenPeriods(tx, {
    contractIds: [contract.id],
    from: input.entry_date,
    to: input.entry_date,
  })
  if (frozen?.status === 'proposed') {
    refusals.push({
      code: DOMAIN_ERROR_CODES.PeriodProposed,
      status: 409,
      message_ar: 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً',
      message_en: `accounting period ${frozen.yearMonth} is proposed for close; withdraw the proposal first`,
      details: { period_id: frozen.id, year_month: frozen.yearMonth, status: frozen.status },
    })
  } else if (frozen?.status === 'closed') {
    refusals.push({
      code: DOMAIN_ERROR_CODES.PeriodClosed,
      status: 409,
      message_ar: `الفترة المحاسبية ${frozen.yearMonth} مقفلة — بعد الإقفال المسار هو الفروقات، لا تعديل`,
      message_en: `accounting period ${frozen.yearMonth} is closed; corrections use settlement components`,
      details: { period_id: frozen.id, year_month: frozen.yearMonth, status: frozen.status },
    })
  }

  if (input.acceptance_only === true) return refusals

  if (input.mode === 'create') {
    const { rows } = await tx.query<ExistingDayRow>(
      `SELECT id, person_id, version, payable_seconds
         FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date AND legal_entity_id = $3
          AND NOT voided_by_reattribution`,
      [contract.id, input.entry_date, legalEntityId],
    )
    // PD-208: a SECOND `POST /attendance/manual` on the same (contract, day) is 409
    // `AttendanceRecordExists`, and PD-673 did not change that — a second segment is a
    // `PUT /attendance/{id}/segments` act, never a second create (§11 R1/R7; the mixed-origin
    // day is `gates/inout/split-shift.spec.ts`, not this path). It carries the
    // `attendance_record_id` and `version` the caller's next move
    // (`PUT /attendance/{id}` with `expected_version`) needs.
    //
    // WS-C4b had narrowed the check to totals-only writes (`!input.interval`), letting an
    // interval create fall through to the overlap query below — where, on a `create`, the
    // row's OWN segment matches itself and the caller was answered `AttendanceOverlap`.
    // That narrowed the CODE a same-day duplicate receives, not just whether it was refused.
    //
    // The one exception is R7's device refusal: when the existing day holds an effective
    // DEVICE segment that the typed interval actually OVERLAPS, the overlap query below must
    // answer `DeviceSegmentExists` («استخدم T-6») rather than the same-day code, because
    // device evidence is superseded only by a T-6 repair. A typed interval that does NOT
    // overlap the device day is not a supersession attempt and keeps `AttendanceRecordExists`
    // — the mixed-origin day `gates/inout/write-admissibility.spec.ts` witnesses.
    const existingDay = rows[0]
    if (existingDay) {
      const typed = intervalOf(input)
      let overDevice = false
      if (typed) {
        const { rows: deviceRows } = await tx.query<{ overlaps: boolean }>(
          `SELECT EXISTS (
             SELECT 1
               FROM punch_pair pp
              WHERE pp.person_id = $1 AND pp.legal_entity_id = $2
                AND pp.employment_contract_id = $3
                AND pp.entry_date BETWEEN ($4::date - 1) AND ($4::date + 1)
                AND pp.origin IN ('device', 'device_repaired')
                AND ${effectiveSegmentPredicateForDay('pp')}
                AND tstzrange(pp.in_at, pp.out_at, '[)')
                  && tstzrange($5::timestamptz, $6::timestamptz, '[)')
           ) AS overlaps`,
          [contract.person_id, legalEntityId, contract.id, input.entry_date, typed.inAt, typed.outAt],
        )
        overDevice = deviceRows[0]?.overlaps === true
      }
      if (!overDevice) refusals.push(sameContractDayRefusal(input, existingDay))
    }
  }

  const candidate = intervalOf(input)
  if (candidate) {
    if (candidate.seconds > MANUAL_ENTRY_MAX_SECONDS || candidate.seconds < 0) {
      // MA-1.6 appears after overlap and day-total checks; the refusal is added there below.
    } else {
      const { rows } = await tx.query<IntervalRow>(
        `WITH intervals AS (
           SELECT ar.id AS record_id, pp.employment_contract_id AS contract_id,
                  pp.in_at, pp.out_at, pp.origin
             FROM punch_pair pp
             LEFT JOIN attendance_record ar
               ON ar.person_id = pp.person_id
              AND ar.employment_contract_id = pp.employment_contract_id
              AND ar.entry_date = pp.entry_date
              AND NOT ar.voided_by_reattribution
            WHERE pp.person_id = $1 AND pp.legal_entity_id = $2
              AND pp.employment_contract_id IS NOT NULL
              AND ($7::text IS NULL OR NOT EXISTS (
                SELECT 1
                  FROM attendance_record writing
                 WHERE writing.id = $7::text
                   AND writing.employment_contract_id = $3
                   AND writing.entry_date = $4::date
                   AND writing.punch_pair_id = pp.id
              ))
              -- R7 / PD-256 amended: a from-to correction supersedes ONLY the TYPED and
              -- ACCEPTED segments of this exact person/contract day, including automatic
              -- pairs not linked from the record. DEVICE pairs are never in that set: the
              -- exemption below is narrowed to the two human origins, so an overlapping
              -- device segment falls through to the overlap query and is refused with
              -- «استخدم T-6» rather than silently superseded.
              AND NOT ($7::text IS NOT NULL
                       AND pp.employment_contract_id = $3
                       AND pp.entry_date = $4::date
                       AND pp.origin IN ('supervisor_typed', 'roster_suggestion_accepted'))
              AND pp.entry_date BETWEEN ($4::date - 1) AND ($4::date + 1)
              AND ${effectiveSegmentPredicateForDay('pp')}
              AND pp.in_at IS NOT NULL AND pp.out_at IS NOT NULL
         )
         SELECT record_id, contract_id, in_at, out_at, origin
           FROM intervals
          WHERE tstzrange(in_at, out_at, '[)') && tstzrange($5::timestamptz, $6::timestamptz, '[)')
          ORDER BY in_at, contract_id
          LIMIT 1`,
        [
          contract.person_id,
          legalEntityId,
          contract.id,
          input.entry_date,
          candidate.inAt,
          candidate.outAt,
          input.mode === 'adjust' ? (input.record_id ?? null) : null,
        ],
      )
      const overlap = rows[0]
      if (overlap) {
        // R7 / PD-256 amended: an overlapping DEVICE segment is not a correction target at
        // all. The refusal names T-6 because that is the one act that may supersede device
        // evidence, and it is a DIFFERENT refusal from the generic overlap so the screen can
        // send the supervisor to the repair flow rather than to another free-text attempt.
        const overDevice = overlap.origin === 'device' || overlap.origin === 'device_repaired'
        refusals.push(overDevice
          ? {
            code: DOMAIN_ERROR_CODES.DeviceSegmentExists,
            status: 409,
            message_ar: 'يوجد حضور من الجهاز لهذا الوقت — استخدم T-6',
            message_en: 'device attendance already covers this interval — use T-6 to repair it',
            details: {
              other_attendance_record_id: overlap.record_id,
              other_contract_id: overlap.contract_id,
              other_segment_origin: overlap.origin,
              other_interval: { in_at: overlap.in_at.toISOString(), out_at: overlap.out_at.toISOString() },
            },
          }
          : {
            code: DOMAIN_ERROR_CODES.AttendanceOverlap,
            status: 409,
            message_ar: 'وقت الدوام يتداخل مع سجل آخر لهذا الموظف',
            message_en: 'the entered interval overlaps another contract record for this person',
            details: {
              other_attendance_record_id: overlap.record_id,
              other_contract_id: overlap.contract_id,
              other_interval: { in_at: overlap.in_at.toISOString(), out_at: overlap.out_at.toISOString() },
            },
          })
      }
    }
  }

  const requestedSeconds = candidate?.seconds ?? input.seconds
  if (requestedSeconds !== undefined) {
    const { rows } = await tx.query<{ total_seconds: number }>(
      `SELECT COALESCE(SUM(ar.payable_seconds), 0)::int AS total_seconds
         FROM attendance_record ar
        WHERE ar.person_id = $1 AND ar.entry_date = $2::date AND ar.legal_entity_id = $3
          AND ($4::text IS NULL OR ar.id <> $4)`,
      [contract.person_id, input.entry_date, legalEntityId, input.mode === 'adjust' ? (input.record_id ?? null) : null],
    )
    const personDaySeconds = (rows[0]?.total_seconds ?? 0) + requestedSeconds
    if (personDaySeconds > MANUAL_ENTRY_MAX_SECONDS) {
      refusals.push({
        code: DOMAIN_ERROR_CODES.PersonDayOver24h,
        status: 422,
        message_ar: 'إجمالي دوام الموظف في هذا اليوم يتجاوز 24 ساعة',
        message_en: 'the employee’s total attendance for this day would exceed 24 hours',
        details: {
          person_id: contract.person_id,
          entry_date: input.entry_date,
          existing_seconds: rows[0]?.total_seconds ?? 0,
          requested_seconds: requestedSeconds,
          max_seconds: MANUAL_ENTRY_MAX_SECONDS,
        },
      })
    }
  }

  if (input.interval) {
    // WS-D: THE 24-HOUR RULE BELONGS TO THE SCHEMA, not here. This check used to compare the
    // two raw clock strings and refuse any pair that read the same — which is exactly the rule
    // R1 amends, because a 06:00→06:00 coverage day IS legal when the client says so with
    // `ends_next_day`. Both writers that reach here (`manualEntryShapeSchema`'s deprecated
    // from-to arm and `segmentInputsSchema`) now own that refusal, and they own it with a
    // message that names the fix. What survives here is the bound the schema cannot express,
    // measured on the COMPOSED span: no interval may run longer than a day.
    //
    // The composed `seconds` is the honest measure rather than the clock pair, because the
    // clocks are ambiguous by design on a `starts_next_day` segment — `03:00 → 06:00` is
    // three hours or twenty-seven depending on the day it is resolved against, and only the
    // composed instant pair knows which.
    if (candidate && (candidate.seconds < 0 || candidate.seconds > MANUAL_ENTRY_MAX_SECONDS)) {
      refusals.push(validationRefusal('out_at', 'مدة الدوام يجب ألا تتجاوز 24 ساعة', 'the attendance interval cannot exceed 24 hours'))
    }
  }
  if (input.seconds !== undefined && (!Number.isInteger(input.seconds) || input.seconds < 0 || input.seconds > MANUAL_ENTRY_MAX_SECONDS)) {
    refusals.push(validationRefusal('seconds', 'الساعات يجب أن تكون بين صفر و24 ساعة', 'seconds must be between 0 and 86400'))
  }

  const acceptedFreshSuggestion = input.accepted_suggestion === true && input.stale_reference !== true
  if (!input.reason_code_id) {
    if (!acceptedFreshSuggestion) {
      refusals.push(reasonRefusal('reason_code_id', 'اختر رمز سبب إدخال الدوام', 'a reason code is required for manual attendance'))
    }
    return refusals
  }

  const reasonRefusalFound = await checkManualReason(tx, legalEntityId, input.reason_code_id, input.note ?? null)
  if (reasonRefusalFound) refusals.push(reasonRefusalFound)

  return refusals
}

/**
 * MA-2's reason rule on its own: a live `attendance_correction` code of the caller's legal
 * entity, with a non-blank note when the code demands one. `checkManualWrite` ends with it,
 * and the T-6 repair (`ingestion/punches.service.ts`), which has no contract-day to hand the
 * full check before attribution, calls it directly — one rule, two callers.
 */
export async function checkManualReason(
  tx: Tx,
  legalEntityId: string,
  reasonCodeId: string,
  note: string | null,
): Promise<ManualWriteRefusal | null> {
  const { rows: reasonRows } = await tx.query<ReasonRow>(
    `SELECT name_ar, requires_note
       FROM reason_code
      WHERE id = $1 AND legal_entity_id = $2 AND domain = 'attendance_correction' AND retired_at IS NULL`,
    [reasonCodeId, legalEntityId],
  )
  const reason = reasonRows[0]
  if (!reason) {
    return validationRefusal('reason_code_id', 'رمز السبب غير متاح لتصحيح الدوام', 'reason code is not a live attendance correction reason')
  }
  if (reason.requires_note && !note?.trim()) {
    return reasonRefusal('note', 'هذا السبب يتطلب كتابة توضيح', 'this reason code requires a non-blank note')
  }
  return null
}

/** A refusal from this module as the `DomainError` a write throws. */
export function manualWriteRefusalError(refusal: ManualWriteRefusal): DomainError {
  return new DomainError({
    code: refusal.code as keyof typeof DOMAIN_ERROR_CODES,
    status: refusal.status,
    messageAr: refusal.message_ar,
    messageEn: refusal.message_en,
    details: refusal.details,
  })
}

/** Apply the first refusal from the shared ordered verdict list. */
export async function assertManualWrite(tx: Tx, scope: ScopeContext, input: ManualWriteInput): Promise<void> {
  const refusal = (await checkManualWrite(tx, scope, input))[0]
  if (!refusal) return
  if (refusal.code === 'OutOfScope') {
    throw new Error(`employment contract ${input.contract_id} does not exist`)
  }
  throw manualWriteRefusalError(refusal)
}

/** Shape a refusal for the sync outbox's durable per-command rejection receipt. */
export function manualWriteRefusalText(refusal: ManualWriteRefusal): string {
  return `${refusal.code}: ${refusal.message_ar}`
}

/** Adapter for callers that already have the public manual-entry request shape. */
export function manualEntryRuleInput(
  input: ManualEntryInput,
  options: Omit<ManualWriteInput, 'contract_id' | 'entry_date' | 'mode' | 'interval' | 'seconds' | 'reason_code_id' | 'note' | 'accepted_suggestion'> & {
    mode: 'create' | 'adjust'
  },
): ManualWriteInput {
  const interval = input.in_at !== undefined && input.out_at !== undefined
    ? { in_at: input.in_at, out_at: input.out_at }
    : undefined
  return {
    ...options,
    contract_id: input.contract_id,
    entry_date: input.entry_date,
    interval,
    reason_code_id: input.reason_code_id,
    note: input.note,
    accepted_suggestion: input.accepted_suggestion,
  }
}
