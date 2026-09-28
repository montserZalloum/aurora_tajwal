import { z } from 'zod'
import { dateString, id, periodString, reasonText, timeString } from '../common.js'
import { pageQuerySchema } from '../pagination.js'
import type { RosterDaySource } from './projection.js'

/**
 * The temporary roster coverage exception — «استثناء تغطية مؤقت» (migration 0745).
 *
 * THE CASE. A 12-hour worker covers his absent colleague's shift as well as his own — about
 * 24 hours — then rests on a shift he was rostered to work, and returns to his rotation.
 * The client's rule: a REDISTRIBUTION of the hours the roster already asks for, not
 * overtime and not a pattern change. `12 + 12 → 24 + 0`.
 *
 * THE INVARIANT. Over the exception's window, Σ required hours before = Σ after, exactly.
 * The service refuses an unbalanced request (`422 CoverageExceptionUnbalanced`) and the
 * schema refuses to store one (a CHECK on the header, a deferred trigger on the days).
 *
 * HOW IT DIFFERS FROM THE FLIP (`flip.ts`). A flip moves a contract onto another pattern
 * from a date onward, open-ended, forward-only. A coverage exception changes NOTHING about
 * the assignment, the pattern, the cycle or the crew offset: it is a dated, bounded day
 * override that the roster walk reads first, and when its window ends the walk falls back
 * to the same segment it always read — the return to the rotation is automatic.
 *
 * GOVERNED. Requested (`rostering.coverage_exception.request`), then approved by a
 * DIFFERENT user (`rostering.coverage_exception.approve`). Only an approved exception reaches
 * the roster; approving reruns classification and reopens the touched approved days in the
 * same transaction. Past-dated requests are allowed within a configured limit and never into
 * a closed or close-proposed month.
 */

export const COVERAGE_EXCEPTION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'cancelled',
  'revoked',
  /** The system's own transition: the roster under the window changed after the request
   *  was proved balanced (a holiday, a special period, a pattern-day edit). */
  'invalidated',
] as const
export type CoverageExceptionStatus = (typeof COVERAGE_EXCEPTION_STATUSES)[number]
export const COVERAGE_EXCEPTION_STATUS_LABEL_AR = {
  pending: 'بانتظار الاعتماد',
  approved: 'معتمد',
  rejected: 'مرفوض',
  cancelled: 'ملغى',
  revoked: 'مسحوب',
  invalidated: 'أُبطل لتغيّر الروستر',
} as const satisfies Record<CoverageExceptionStatus, string>

export const COVERAGE_DAY_KINDS = ['work', 'rest'] as const
export type CoverageDayKind = (typeof COVERAGE_DAY_KINDS)[number]

/** The longest window one exception may span, in days (the schema's own CHECK). */
export const COVERAGE_EXCEPTION_MAX_WINDOW_DAYS = 31
/** A work day may be at most one calendar day long. */
export const COVERAGE_EXCEPTION_MAX_DAY_SECONDS = 86_400

/**
 * One proposed day. `seconds` is what the roster will demand that day after approval; a
 * `rest` day carries 0. `window_start` is the wall-clock start of the day's shift (Amman);
 * omitted on a work day, the baseline shift's own start is used — a 24-hour cover starting
 * with the worker's own 06:00 shift runs 06:00 → 06:00.
 */
export const coverageExceptionDayInputSchema = z
  .object({
    date: dateString,
    day_kind: z.enum(COVERAGE_DAY_KINDS),
    seconds: z.number().int().min(0).max(COVERAGE_EXCEPTION_MAX_DAY_SECONDS),
    window_start: timeString.nullable().default(null),
  })
  .superRefine((day, ctx) => {
    if (day.day_kind === 'rest' && day.seconds !== 0) {
      ctx.addIssue({ code: 'custom', message: 'a rest day carries 0 seconds', path: ['seconds'] })
    }
    if (day.day_kind === 'work' && day.seconds === 0) {
      ctx.addIssue({ code: 'custom', message: 'a work day carries positive seconds', path: ['seconds'] })
    }
  })
export type CoverageExceptionDayInput = z.infer<typeof coverageExceptionDayInputSchema>

/** The traceability half: whose shift was covered. Never changes the absent colleague. */
const coverageContextShape = {
  absent_employment_contract_id: id.nullable().default(null),
  covered_shift_type_id: id.nullable().default(null),
  covered_position: z.string().trim().max(200).nullable().default(null),
}

/** The full distribution the operator proposes: every date of the window, once. */
export const coverageExceptionDraftSchema = z.object({
  employment_contract_id: id,
  days: z.array(coverageExceptionDayInputSchema).min(1).max(COVERAGE_EXCEPTION_MAX_WINDOW_DAYS),
  ...coverageContextShape,
})
export type CoverageExceptionDraft = z.infer<typeof coverageExceptionDraftSchema>

export const createCoverageExceptionSchema = coverageExceptionDraftSchema.extend({
  reason: reasonText,
})
export type CreateCoverageExceptionInput = z.infer<typeof createCoverageExceptionSchema>

/**
 * The starting point R-12 offers: the cover day and (optionally) who was absent. The server
 * answers with a balanced default — the cover day carries its own shift plus the hours of
 * the compensating rest, and the compensating rest is the worker's NEXT scheduled work day
 * unless `compensating_rest_date` names another.
 */
export const proposeCoverageExceptionSchema = z.object({
  employment_contract_id: id,
  cover_date: dateString,
  compensating_rest_date: dateString.nullable().default(null),
  ...coverageContextShape,
})
export type ProposeCoverageExceptionInput = z.infer<typeof proposeCoverageExceptionSchema>

export const decideCoverageExceptionSchema = z.object({
  note: z.string().trim().max(1000).nullable().default(null),
})
export type DecideCoverageExceptionInput = z.infer<typeof decideCoverageExceptionSchema>

export const rejectCoverageExceptionSchema = z.object({ reason: reasonText })
export type RejectCoverageExceptionInput = z.infer<typeof rejectCoverageExceptionSchema>

export const revokeCoverageExceptionSchema = z.object({ reason: reasonText })
export type RevokeCoverageExceptionInput = z.infer<typeof revokeCoverageExceptionSchema>

export const listCoverageExceptionsQuerySchema = z.strictObject({
  status: z.enum(COVERAGE_EXCEPTION_STATUSES).optional(),
  contract: id.optional(),
  /** Exceptions whose window touches this month. */
  period: periodString.optional(),
  ...pageQuerySchema.shape,
})
export type ListCoverageExceptionsQuery = z.infer<typeof listCoverageExceptionsQuerySchema>

/** A shift window on the wire: `HH:mm` Amman wall clock, and whether it ends the next day. */
export type CoverageWindow = {
  window_start: string
  window_end: string
  crosses_midnight: boolean
}

/** What the roster says a day is WITHOUT the exception — `rostering_day()` at request time. */
export type CoverageBaselineDay = {
  source: Exclude<RosterDaySource, 'coverage_exception'>
  day_kind: 'work' | 'rest' | 'public_holiday' | null
  seconds: number
  pattern_code: string | null
  window: CoverageWindow | null
}

export type CoverageProposedDay = {
  day_kind: CoverageDayKind
  seconds: number
  window: CoverageWindow | null
}

export type CoverageExceptionDayPreview = {
  date: string
  baseline: CoverageBaselineDay
  proposed: CoverageProposedDay
  changed: boolean
}

export type CoverageExceptionIssue = {
  /** The date the issue is about, or null for a whole-window issue (the balance). */
  date: string | null
  code:
    | 'unbalanced'
    | 'no_roster'
    | 'public_holiday'
    | 'face_mismatch'
    | 'not_contiguous'
    | 'duplicate_date'
    | 'window_too_long'
    | 'window_required'
    | 'unchanged'
    | 'too_old'
    | 'period_closed'
    | 'overlap'
  message_ar: string
  message_en: string
}

/**
 * The before/after R-12 draws, computed from the SAME walk the approval will change. The
 * request can be filed only when `issues` is empty — and `balanced` is the one the screen
 * shows loudest: `difference_seconds` must be exactly 0.
 */
export type CoverageExceptionPreview = {
  employment_contract_id: string
  person_id: string
  person_name_ar: string | null
  master_job_number: string | null
  department_id: string | null
  from_date: string
  to_date: string
  days: readonly CoverageExceptionDayPreview[]
  baseline_seconds: number
  proposed_seconds: number
  difference_seconds: number
  balanced: boolean
  issues: readonly CoverageExceptionIssue[]
  can_submit: boolean
  baseline_hash: string
  /** On a propose: the compensating rest date the server chose (or was given). */
  compensating_rest_date?: string | null
  absent_employment_contract_id: string | null
  absent_person_name_ar: string | null
  covered_shift_type_id: string | null
  covered_position: string | null
}

export type CoverageExceptionDayRow = {
  date: string
  baseline_source: 'override' | 'segment'
  baseline_day_kind: 'work' | 'rest'
  baseline_seconds: number
  baseline_pattern_code: string | null
  day_kind: CoverageDayKind
  seconds: number
  window: CoverageWindow | null
}

export type CoverageExceptionRow = {
  id: string
  legal_entity_id: string
  status: CoverageExceptionStatus
  employment_contract_id: string
  person_id: string
  person_name_ar: string | null
  master_job_number: string | null
  department_id: string | null
  department_name_ar: string | null
  from_date: string
  to_date: string
  reason: string
  absent_employment_contract_id: string | null
  absent_person_name_ar: string | null
  covered_shift_type_id: string | null
  covered_shift_name_ar: string | null
  covered_position: string | null
  baseline_seconds: number
  proposed_seconds: number
  requested_by: string
  requested_by_name: string | null
  requested_at: string
  decided_by: string | null
  decided_by_name: string | null
  decided_at: string | null
  decision_note: string | null
  revoked_by: string | null
  revoked_by_name: string | null
  revoked_at: string | null
  revoke_reason: string | null
  invalidated_at: string | null
  /** Arabic: which dates of the underlying roster changed, and that a new request is needed. */
  invalidation_reason: string | null
  days: readonly CoverageExceptionDayRow[]
}
