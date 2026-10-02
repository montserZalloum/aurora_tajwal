import type { LatenessCountMode } from '../rules/templates/lateness_policy.js'
import type { QueueKind } from './enums.js'

/**
 * Attendance day facts (attendance-policy review, 24 Sep 2026) — what happened on one
 * contract-day, judged by the policies in effect on it. DERIVED ON READ from the roster,
 * the records, approved leave, the open review items and the resolved `absence_policy`,
 * `lateness_policy` and `grace_policy`; nothing here is stored and nothing here moves
 * money. Screens (T-4 first, G-21) display these facts; they never compute them, and no
 * grace value, absence definition or lateness formula lives in a screen.
 *
 * THE STATUS ORDER IS THE DOMAIN, not a parameter: a day outside the contract, a day with
 * no roster, a public holiday, a rest day, an approved leave day, a fingerprint-exempt
 * worker's day and a day not yet over are never absences. Only a rostered WORK day that is
 * over can be `present`, `absent`, `pending` or `not_assessed`.
 */
export const ATTENDANCE_DAY_STATUSES = [
  /** A work day with attendance: a record carrying more than zero payable hours. */
  'present',
  /** A work day with no attendance (no record, or zero hours only) and nothing unresolved. */
  'absent',
  /** A work day with no attendance yet and an unresolved review item that may produce it. */
  'pending',
  'rest',
  'public_holiday',
  'leave',
  /** The worker is fingerprint-exempt: the day comes from the roster, not the device. */
  'exempt',
  /** No assignment and no transition override cover the date for this contract. */
  'not_rostered',
  /** The date is outside the employment contract's validity. */
  'not_employed',
  /** Today or later: the day is not over, so it cannot be judged. */
  'upcoming',
  /** A work day with no attendance and no `absence_policy` in effect on its date. */
  'not_assessed',
] as const
export type AttendanceDayStatus = (typeof ATTENDANCE_DAY_STATUSES)[number]

export const ATTENDANCE_DAY_STATUS_AR = {
  present: 'حاضر',
  absent: 'غائب',
  pending: 'معلّق',
  rest: 'راحة',
  public_holiday: 'عطلة رسمية',
  leave: 'إجازة',
  exempt: 'معفى من البصمة',
  not_rostered: 'بلا روستر',
  not_employed: 'خارج العقد',
  upcoming: 'لم ينتهِ بعد',
  not_assessed: 'بلا سياسة غياب',
} as const satisfies Record<AttendanceDayStatus, string>

/**
 * Why a PRESENT day carries no lateness: no `lateness_policy` in effect on the date, no
 * roster shift window to measure against, or no arrival instant (a totals-only record).
 */
export const LATENESS_NOT_ASSESSED_REASONS = ['no_policy', 'no_shift_window', 'no_arrival_time'] as const
export type LatenessNotAssessedReason = (typeof LATENESS_NOT_ASSESSED_REASONS)[number]

export const LATENESS_NOT_ASSESSED_REASON_AR = {
  no_policy: 'لا توجد سياسة تأخير سارية في هذا التاريخ',
  no_shift_window: 'لا توجد وردية في الروستر لقياس التأخير',
  no_arrival_time: 'لا يوجد وقت دخول مسجّل',
} as const satisfies Record<LatenessNotAssessedReason, string>

/** A present day's lateness, as the resolved policies counted it. Integer seconds throughout. */
export type LatenessFact = {
  /** The roster shift's start, Asia/Amman wall clock `HH:MM`. */
  expected_start: string
  /** The day's first arrival, an ISO instant. */
  first_in_at: string
  /** Seconds after the shift start; 0 when on time or early. */
  late_seconds: number
  /** What the policy counts: 0 within the grace, otherwise per `count_mode`. */
  counted_seconds: number
  /** Late, but inside the grace — the day counts zero. */
  within_grace: boolean
  /** `grace_policy.lateness_grace_minutes`; 0 when no grace rule is in effect or it is off. */
  grace_minutes: number
  count_mode: LatenessCountMode
  lateness_rule_id: string
  grace_rule_id: string | null
}

export type AttendanceDayFact = {
  employment_contract_id: string
  date: string
  status: AttendanceDayStatus
  /** The `absence_policy` that judged an unattended work day; null otherwise. */
  absence_rule_id: string | null
  /** The unresolved review items that hold (or, under `incomplete_day = absent`, would have held) the day. */
  pending_reasons: readonly QueueKind[]
  /** Set on a present day whose lateness could be measured. */
  lateness: LatenessFact | null
  /** Set on a present day whose lateness could NOT be measured, saying why. */
  lateness_not_assessed: LatenessNotAssessedReason | null
  /**
   * PD-673 §12.3 — is this a PAID leave day? `null` when the day is not leave.
   *
   * `status = 'leave'` does not distinguish paid from unpaid, and study §12.3b needs the
   * difference: a fixed-pay exempt contract counts every employed day EXCEPT unpaid leave,
   * so the SS day count reads this instead of re-deriving the leave type.
   */
  leave_paid: boolean | null
}

/** A month of day facts, counted. Days are contract-days; the person's root sums its contracts. */
export type AttendanceMonthSummary = {
  present_days: number
  absent_days: number
  pending_days: number
  /** Unattended work days with no `absence_policy` in effect — «cannot judge», never «absent». */
  not_assessed_days: number
  /** Present days whose counted lateness is above zero. */
  late_days: number
  /** Σ counted lateness, integer seconds. */
  late_seconds: number
  /** Present days whose lateness could not be measured (see `LatenessNotAssessedReason`). */
  lateness_not_assessed_days: number
  absent_dates: readonly string[]
  pending_dates: readonly string[]
}
