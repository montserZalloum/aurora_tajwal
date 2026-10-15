import {
  CONTRACT_ALLOWANCE_SCOPE_LABEL_AR,
  CONTRACT_ALLOWANCE_SCOPE_TYPES,
  CONTRACT_OVERLAP_LABEL_AR,
  overtimeEligibilityAllowed,
  requiredPayRateKind,
  type AttendanceType,
  type ContractAllowanceReadRow,
  type ContractAllowanceScopeType,
  type ContractOverlapCode,
  type ContractOverlapRef,
  type PayRateKind,
} from '@tajwal/contracts'
import { fmtDate } from '../../../lib/format'
import type { ApiError } from '../../../api/client'
import { fieldErrorFor, type FieldError } from '../../../lib/api-errors'

/**
 * E-3's pure logic, lifted out of `../E03ContractLinking.tsx` so the month-axis
 * clipping and the two request-body builders are testable without a DOM. NOTHING
 * here imports React or calls a hook: these functions decide, the page executes
 * (`mutate`, `onSuccess`, the reason guard). Every coercion and every comparison is
 * byte-identical to the code that lived in the page — the DOM-level spec
 * (`app/test/pages/e03.spec.tsx`) is the proof nothing moved semantically.
 *
 * Two things this file no longer does, both on the client's instruction of 21 Sep:
 *
 *   **It does not carry a billing rate.** «بالعقد نفسه الـ HR ما له دخل يحط قديش بايع
 *   البوزيشن» — the sale price belongs to the commercial side (A-1's commercial
 *   contract, A-4's price list), and E-3 is HR's screen. The COLUMN survives, because
 *   phase 7's precedence chain still reads it and `field_visibility` already masks it
 *   for `hr`; what ends here is HR typing it. The create body sends `null` and the
 *   amendment never names the key, so an amendment made on this screen leaves whatever
 *   the commercial side set exactly where it was.
 *
 *   **It does not guess a rate unit.** `requiredPayRateKind` answers for the three the
 *   client ruled and returns `undefined` for مقطوع, which he was never asked about. The
 *   form asks the operator in that one case rather than picking for him — the old local
 *   map picked `monthly`, the seed generator picked `ساعة`, and neither had been told.
 */

/** The unit a مقطوع contract falls back to when the operator has not touched the select. */
export const LUMP_SUM_DEFAULT_RATE_KIND: PayRateKind = 'monthly'

/**
 * The unit the form must SEND, and whether the operator may choose it. A ruled type
 * locks the unit; مقطوع leaves it open.
 */
export function payRateKindFor(attendanceType: string, chosen: PayRateKind): PayRateKind {
  return requiredPayRateKind(attendanceType as AttendanceType) ?? chosen
}

/** True where the client has ruled, so the unit is shown and not offered. */
export function payRateKindIsLocked(attendanceType: string): boolean {
  return requiredPayRateKind(attendanceType as AttendanceType) !== undefined
}

/** `مقطوع` is never eligible for overtime; the other three are the operator's choice. */
export function overtimeAllowedFor(attendanceType: string): boolean {
  return overtimeEligibilityAllowed(attendanceType as AttendanceType)
}

/** A proposed month freezes a contract amendment at its first changed date (30 Sep 2026). */
export function contractAmendDateError(error: ApiError | null | undefined): FieldError | undefined {
  const fieldError = fieldErrorFor(error, 'effective_from')
  if (fieldError || error?.code !== 'PeriodProposed') return fieldError
  return {
    path: 'effective_from',
    code: error.code,
    message_ar: error.messageAr || 'الشهر مقترح للإقفال — اسحب اقتراح الإقفال أولاً',
    message_en: error.messageEn,
  }
}

/** Clip a contract's `[from, to)` to the page's `year` month axis; open-ended runs to year end. */
export function monthRange(from: string, to: string | null, year: number): [number, number] {
  const start = from.slice(0, 4) < String(year) ? 1 : from.slice(0, 4) > String(year) ? 12 : Number(from.slice(5, 7))
  let end = 12
  if (to) {
    end = to.slice(0, 4) < String(year) ? 1 : to.slice(0, 4) > String(year) ? 12 : Number(to.slice(5, 7))
  }
  return [Math.min(Math.max(start, 1), 12), Math.min(Math.max(end, 1), 12)]
}

export type AddForm = {
  site_id: string
  work_package_id: string
  device_work_code: string
  department_id: string
  job_title_id: string
  /** Empty means «بدون درجة» and prices from A-4's all-grades cell. */
  grade_id: string
  attendance_type: string
  pay_rate: string
  /** Only ever read for مقطوع; the ruled three overwrite it in `toCreateBody`. */
  pay_rate_kind: PayRateKind
  effective_from: string
  effective_to: string
  overtime_eligible: boolean
  is_primary: boolean
  /** The optional recurring allowance captured with the contract (E2E-R02-003). */
  allowance: AddAllowanceForm
}

// ------------------------------------------------------- recurring allowances (E-3)

/**
 * The optional allowance a NEW contract carries. It is created as a SEPARATE
 * `contract_allowance` row after the contract exists (the amount must never be folded into
 * the basic rate — PD-371, E2E-R02-003), over the contract's own window.
 */
export type AddAllowanceForm = {
  enabled: boolean
  scope: ContractAllowanceScopeType
  amount: string
  note: string
  /** Required once the block is enabled: the write is audited (§7/BR-16). */
  reason: string
}

export const emptyAddAllowanceForm = (): AddAllowanceForm => ({
  enabled: false,
  scope: 'general',
  amount: '',
  note: '',
  reason: '',
})

/** The `POST /contracts/{id}/allowances` body from the add dialog's optional block. */
export function toAddAllowanceBody(
  allowance: AddAllowanceForm,
  validFrom: string,
  validTo: string | null,
) {
  return {
    scope: allowance.scope,
    amount: allowance.amount.trim(),
    valid_from: validFrom,
    valid_to: validTo,
    note: allowance.note.trim() || null,
    reason: allowance.reason.trim(),
  }
}

/** The full add form in the per-contract allowance manager. */
export type AllowanceForm = {
  scope: ContractAllowanceScopeType
  amount: string
  valid_from: string
  valid_to: string
  note: string
  reason: string
}

export const emptyAllowanceForm = (): AllowanceForm => ({
  scope: 'general',
  amount: '',
  valid_from: '',
  valid_to: '',
  note: '',
  reason: '',
})

export function toAllowanceCreateBody(form: AllowanceForm) {
  return {
    scope: form.scope,
    amount: form.amount.trim(),
    valid_from: form.valid_from,
    valid_to: form.valid_to || null,
    note: form.note.trim() || null,
    reason: form.reason.trim(),
  }
}

/** The amend form reuses E-3's memo-date + effective-date + reason pattern (DD-9/A8). */
export type AllowanceAmendForm = {
  allowance: ContractAllowanceReadRow
  memo_date: string
  /** The FIRST day at the new amount (memo + 1). */
  effective_from: string
  amount: string
  reason: string
}

/** Only the amount travels; an untouched amount leaves the successor's value unchanged. */
export function toAllowanceAmendChanges(form: { amount: string }): { amount?: string } {
  const changes: { amount?: string } = {}
  if (form.amount.trim()) changes.amount = form.amount.trim()
  return changes
}

export type AllowanceEndForm = {
  allowance: ContractAllowanceReadRow
  effective_to: string
  reason: string
}

/** The §2.8 scope in the operator's own words; an unknown scope falls back to its code. */
export function allowanceScopeLabelAr(scope: string): string {
  return (CONTRACT_ALLOWANCE_SCOPE_LABEL_AR as Record<string, string | undefined>)[scope] ?? scope
}

/** Live on `asOf` under the half-open `[valid_from, valid_to)` (PD-39). */
export function allowanceIsLive(allowance: ContractAllowanceReadRow, asOf: string): boolean {
  return allowance.voided_at === null &&
    allowance.valid_from <= asOf &&
    (allowance.valid_to === null || asOf < allowance.valid_to)
}

/** The windows live on a date, in `valid_from` order — what the contract row shows. */
export function liveAllowances(
  rows: readonly ContractAllowanceReadRow[],
  asOf: string,
): ContractAllowanceReadRow[] {
  return rows.filter((row) => allowanceIsLive(row, asOf))
}

export { CONTRACT_ALLOWANCE_SCOPE_LABEL_AR, CONTRACT_ALLOWANCE_SCOPE_TYPES }
export type { ContractAllowanceScopeType }

/**
 * The `POST /persons/{id}/contracts` body: empty strings become `null` on the two
 * optional fields, and `pay_rate_kind` follows the attendance type wherever the client
 * has ruled it. Overlap is never decided here — the server alone refuses, with a 409 on
 * the dates — and neither is the rate unit: the server re-checks the same rule through
 * `contractShapeIssues`, so a stale browser cannot post a pair the model forbids.
 *
 * `billing_rate` is `null`, always. It is sent rather than omitted because
 * `createContractSchema` defaults the key to `null` anyway, and an explicit null is the
 * screen SAYING it set no sale price rather than having forgotten the field.
 */
export function toCreateBody(form: AddForm) {
  const attendanceType = form.attendance_type
  return {
    site_id: form.site_id,
    department_id: form.department_id || null,
    work_package_id: form.work_package_id || null,
    job_title_id: form.job_title_id,
    grade_id: form.grade_id || null,
    contract_type_id: null,
    attendance_type: attendanceType as 'شهري',
    effective_from: form.effective_from,
    effective_to: form.effective_to || null,
    pay_rate_kind: payRateKindFor(attendanceType, form.pay_rate_kind),
    pay_rate: form.pay_rate,
    billing_title_id: null,
    billing_rate: null,
    overtime_eligible: form.overtime_eligible && overtimeAllowedFor(attendanceType),
    is_primary: form.is_primary,
    pay_model_override_id: null,
    device_work_code: form.device_work_code.trim() || null,
  }
}

/**
 * What a stored contract must be corrected to before an amendment can pass, as `changes`
 * keys; empty when it already obeys both rules of 21 Sep (`contractShapeIssues`). The
 * server checks the MERGED successor, so a row written before a rule — a شفتات contract
 * stored `hourly` while the rule said «ساعة» (E2E-011, superseded 26 Sep), a مقطوع one
 * still overtime-eligible — refuses every amendment that inherits the breach. The shifts
 * pricer already reads `pay_rate` as the monthly salary, so the unit relabel re-prices
 * nothing. مقطوع's unit is unruled and never guessed.
 */
export function shapeCorrectionsFor(contract: {
  attendance_type: string
  pay_rate_kind: PayRateKind
  overtime_eligible: boolean
}): { pay_rate_kind?: PayRateKind; overtime_eligible?: false } {
  const corrections: { pay_rate_kind?: PayRateKind; overtime_eligible?: false } = {}
  const required = requiredPayRateKind(contract.attendance_type as AttendanceType)
  if (required !== undefined && required !== contract.pay_rate_kind) corrections.pay_rate_kind = required
  if (contract.overtime_eligible && !overtimeAllowedFor(contract.attendance_type)) {
    corrections.overtime_eligible = false
  }
  return corrections
}

/**
 * An amendment's `changes`: only the pay rate the operator actually typed travels,
 * trimmed — an untouched field is absent from the object, so the successor row keeps
 * the value the closed row carried. The one exception is `shapeCorrectionsFor`: the
 * successor carries the ruled values, and the correction alone is a change, so a legacy
 * row can be brought into line without touching its rate. The sale rate is not among the
 * fields this screen may name at all (client, 21 Sep), which is why an amendment made
 * here can never disturb it.
 */
export function toAmendChanges(form: {
  pay_rate: string
  correction_from_start?: boolean
  work_package_id?: string | null
  work_package_changed?: boolean
  grade_id?: string | null
  grade_changed?: boolean
  contract: { attendance_type: string; pay_rate_kind: PayRateKind; overtime_eligible: boolean }
}): Record<string, unknown> {
  if (form.correction_from_start) {
    const correction: Record<string, unknown> = {}
    if (form.pay_rate.trim()) correction.pay_rate = form.pay_rate.trim()
    if (form.work_package_changed) correction.work_package_id = form.work_package_id ?? null
    if (form.grade_changed) correction.grade_id = form.grade_id || null
    return correction
  }
  const changes: Record<string, unknown> = { ...shapeCorrectionsFor(form.contract) }
  if (form.pay_rate.trim()) changes.pay_rate = form.pay_rate.trim()
  if (form.work_package_changed) changes.work_package_id = form.work_package_id ?? null
  if (form.grade_changed) changes.grade_id = form.grade_id || null
  return changes
}

/**
 * The row's standing «عقد متداخل» indicator, derived from `overlaps[]` — the OTHER stored
 * contracts the READ returned, never from the previous save's `warnings[]`. That is the
 * whole point of it: the amber strip is gone on the next reload and this is not.
 *
 * FR-EMP-2 first: an overlap here is NORMAL, not a defect. عتويل (A2) carries one
 * permanently and زيد (A3) two, and nothing about either file is wrong — so the badge
 * reports and never accuses, and it blocks nothing. The screen has no branch that reads it.
 *
 * `code` is the WIDEST of the overlaps this row has, and «widest» means another site:
 * A3's «من أي موقع يُدفع له؟» is the bigger question and a row that has both kinds must
 * ask it. One badge, not one per overlapping contract — a man on four posts would
 * otherwise carry three badges saying the same word, and the count plus the tooltip
 * already answer «كم؟» and «مع أي عقد؟».
 *
 * Returns `null` for the two cases that are NOT the same and must not render alike:
 * `overlaps` absent (a read path that does not compute it — the org-side list, the single
 * contract read) and `overlaps` empty (computed, and this row has none).
 */
export type OverlapIndicator = {
  code: ContractOverlapCode
  label: string
  count: number
  /** The `title=` line: one row per overlapping contract, «مع أي عقد؟» answered in full. */
  detail: string
}

export function overlapIndicatorFor(contract: {
  overlaps?: readonly ContractOverlapRef[]
}): OverlapIndicator | null {
  const overlaps = contract.overlaps
  if (!overlaps || overlaps.length === 0) return null
  const code: ContractOverlapCode = overlaps.some((o) => o.code === 'overlap_other_site')
    ? 'overlap_other_site'
    : 'overlap_same_site'
  return {
    code,
    label: CONTRACT_OVERLAP_LABEL_AR[code],
    count: overlaps.length,
    detail: overlaps.map(describeOverlap).join('\n'),
  }
}

/**
 * One overlapping contract as a human reads a contract — «المسمى · الموقع · القسم · من
 * 01/01/2026 إلى 30/06/2026». The id is deliberately absent: it is a wire key, the
 * reviewer is looking at a man's file, and every part that makes the row identifiable to
 * him is already here. An open period says so in words rather than trailing off.
 */
function describeOverlap(overlap: ContractOverlapRef): string {
  const post = [overlap.job_title_ar, overlap.site_name_ar, overlap.department_name_ar]
    .filter(Boolean).join(' · ')
  const period = overlap.effective_to
    ? `من ${fmtDate(overlap.effective_from)} إلى ${fmtDate(overlap.effective_to)}`
    : `من ${fmtDate(overlap.effective_from)} — مستمر`
  return post ? `${post} — ${period}` : period
}
