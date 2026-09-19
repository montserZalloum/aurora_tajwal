/**
 * E-3's pure logic, lifted out of `../E03ContractLinking.tsx` so the month-axis
 * clipping and the two request-body builders are testable without a DOM. NOTHING
 * here imports React or calls a hook: these functions decide, the page executes
 * (`mutate`, `onSuccess`, the reason guard). Every coercion and every comparison is
 * byte-identical to the code that lived in the page — the DOM-level spec
 * (`app/test/pages/e03.spec.tsx`) is the proof nothing moved semantically.
 */

/** `pay_rate_kind` follows the attendance type: a يوميات contract is priced per day. */
export const RATE_KIND_OF: Record<string, 'monthly' | 'daily' | 'hourly'> = {
  'شهري': 'monthly', 'يوميات': 'daily', 'شفتات': 'hourly', 'مقطوع': 'monthly',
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
  department_id: string
  job_title_id: string
  attendance_type: string
  pay_rate: string
  billing_rate: string
  effective_from: string
  effective_to: string
  overtime_eligible: boolean
  is_primary: boolean
}

/**
 * The `POST /persons/{id}/contracts` body: empty strings become `null` on the three
 * optional fields, and `pay_rate_kind` follows the attendance type, defaulting to
 * `'hourly'` for a type the lookup does not know. Overlap is never decided here —
 * the server alone refuses, with a 409 on the dates.
 */
export function toCreateBody(form: AddForm) {
  return {
    site_id: form.site_id,
    department_id: form.department_id || null,
    work_package_id: null,
    job_title_id: form.job_title_id,
    grade_id: null,
    contract_type_id: null,
    attendance_type: form.attendance_type as 'شهري',
    effective_from: form.effective_from,
    effective_to: form.effective_to || null,
    pay_rate_kind: RATE_KIND_OF[form.attendance_type] ?? 'hourly',
    pay_rate: form.pay_rate,
    billing_title_id: null,
    billing_rate: form.billing_rate || null,
    overtime_eligible: form.overtime_eligible,
    is_primary: form.is_primary,
    pay_model_override_id: null,
    device_work_code: null,
  }
}

/**
 * An amendment's `changes`: only the rates the operator actually typed travel,
 * trimmed — an untouched field is absent from the object, so the successor row keeps
 * the value the closed row carried.
 */
export function toAmendChanges(form: { pay_rate: string; billing_rate: string }): Record<string, unknown> {
  const changes: Record<string, unknown> = {}
  if (form.pay_rate.trim()) changes.pay_rate = form.pay_rate.trim()
  if (form.billing_rate.trim()) changes.billing_rate = form.billing_rate.trim()
  return changes
}
