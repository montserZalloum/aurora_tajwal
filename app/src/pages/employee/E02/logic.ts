import { REASONED_PERSON_FIELDS, type ReasonedPersonField } from '@tajwal/contracts'
import { isMasked, type PersonRow, type PersonStatus } from '../../../api/identity'

/**
 * E-2's pure logic, lifted out of `../E02EmployeeFile.tsx` so the masked-field rules,
 * the digit-shifting percentage, and the two request-body builders are testable
 * without a DOM. NOTHING here imports React or calls a hook: these functions decide,
 * the page executes (`mutate`, `onSuccess`, the tab guard). Every coercion, every
 * conditional key and the key order are byte-identical to the code that lived in the
 * page — the DOM-level spec (`app/test/pages/e02.spec.tsx`) is the proof nothing
 * moved semantically.
 */

export const CHANNELS = ['bank', 'cash', 'exchange_house', 'wallet', 'cheque'] as const

/** A value the caller may edit: present, and not the projection's sentinel. */
export function editableValue(value: string | null | undefined): string | undefined {
  if (value === undefined) return undefined
  if (isMasked(value)) return undefined
  return value ?? ''
}

export type PersonForm = {
  name_ar: string
  name_en: string
  hire_date: string
  gender: string
  /** An A-6 «الجنسيات» row id; `''` is «غير مسجّلة» (FR-EMP-6). */
  nationality_id: string
  status: PersonStatus
  ss_enrolled: boolean
  /** The SSC enrolment date (PD-372); `''` is «غير مسجّل». */
  ss_enrolled_from: string
  ss_number: string
  fingerprint_exempt: boolean
  phone: string
  notes: string
  national_id?: string
  passport_no?: string
  birth_date?: string
  /** The registered SS pot (BR-9d). Sensitive like the three above: `undefined` when the
   *  caller may not edit it, so a payroll run's `ss_pot_missing` has a UI remedy (E2E-007)
   *  only for the roles that may see the value. */
  ss_registered_wage?: string
}

export function makePersonForm(person: PersonRow): PersonForm {
  return {
    name_ar: person.name_ar,
    name_en: person.name_en ?? '',
    hire_date: person.hire_date,
    gender: person.gender ?? 'male',
    nationality_id: person.nationality_id ?? '',
    status: person.status,
    ss_enrolled: person.ss_enrolled,
    ss_enrolled_from: person.ss_enrolled_from ?? '',
    ss_number: person.ss_number ?? '',
    fingerprint_exempt: person.fingerprint_exempt,
    phone: person.phone ?? '',
    notes: person.notes ?? '',
    national_id: editableValue(person.national_id),
    passport_no: editableValue(person.passport_no),
    birth_date: editableValue(person.birth_date),
    ss_registered_wage: editableValue(person.ss_registered_wage),
  }
}

/**
 * What the operator may actually decide about a channel.
 *
 * `swift` and the house's NAME are absent, and that is the shape of the rule rather than
 * an omission (0611): both are derived by the server from the reference row — `bank.swift`
 * and `exchange_house.name_ar` — so a form that held them could only offer to disagree
 * with the catalogue. The form names the REFERENCE (`bank_id`, `exchange_house_id`); the
 * page still DISPLAYS the derived BIC, read-only, from the chosen bank's own row.
 */
export type DisbursementForm = {
  channel: string
  bank_id: string | null
  iban: string
  account_name_en: string
  exchange_house_id: string | null
  wallet_provider: string
  wallet_phone: string
  valid_from: string
}

export const EMPTY_DISBURSEMENT: DisbursementForm = {
  channel: '', bank_id: null, iban: '', account_name_en: '',
  exchange_house_id: null, wallet_provider: '', wallet_phone: '', valid_from: '',
}

/**
 * A statutory rate as the percentage a reader recognises: `"0.0750"` → `"7.50"`.
 *
 * By digits, not by arithmetic. The rates are exact decimal STRINGS in
 * `@tajwal/contracts` precisely so nothing multiplies them (INV-5), and `0.075 * 100`
 * is `7.500000000000001` in this language — a display bug here, and the shape of a real
 * one the day somebody reaches for the same expression next to a wage.
 */
export function asPercent(rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.')
  // The point moves two places right; the digits do not move at all.
  const point = whole.length + 2
  const padded = `${whole}${fraction}`.padEnd(point + 2, '0')
  const head = padded.slice(0, point).replace(/^0+(?=\d)/, '')
  return `${head}.${padded.slice(point, point + 2)}`
}

/** The Arabic name of each field whose change needs a reason (QA-165, BR-16). */
export const REASONED_FIELD_AR: Record<ReasonedPersonField, string> = {
  ss_registered_wage: 'راتب الاشتراك المعتمد',
  ss_enrolled: 'الخضوع للضمان',
  ss_enrolled_from: 'تاريخ الاشتراك في الضمان',
  hire_date: 'تاريخ التعيين',
  fingerprint_exempt: 'الإعفاء من البصمة',
}

/** The reasoned fields the operator changed against what the server sent. */
export function reasonedChanges(base: PersonForm, form: PersonForm): ReasonedPersonField[] {
  const norm = (value: unknown) =>
    typeof value === 'string' ? value.trim().replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : value
  return REASONED_PERSON_FIELDS.filter((field) => norm(base[field]) !== norm(form[field]))
}

/**
 * The `PUT /persons/{id}` body. The masked fields are never in `form` as the sentinel
 * — `makePersonForm` already turned them into `undefined` — so the four conditional
 * keys are added ONLY when the operator may actually edit the field, and no body that
 * leaves this builder can carry the sentinel back to the server (PD-26).
 */
export function toPersonBody(form: PersonForm, reason?: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name_ar: form.name_ar,
    name_en: form.name_en || null,
    hire_date: form.hire_date,
    gender: form.gender,
    nationality_id: form.nationality_id || null,
    status: form.status,
    ss_enrolled: form.ss_enrolled,
    ss_enrolled_from: form.ss_enrolled_from || null,
    ss_number: form.ss_number || null,
    fingerprint_exempt: form.fingerprint_exempt,
    phone: form.phone || null,
    notes: form.notes || null,
  }
  if (form.national_id !== undefined) body.national_id = form.national_id || null
  if (form.passport_no !== undefined) body.passport_no = form.passport_no || null
  if (form.birth_date !== undefined) body.birth_date = form.birth_date || null
  if (form.ss_registered_wage !== undefined) body.ss_registered_wage = form.ss_registered_wage.trim() || null
  if (reason?.trim()) body.reason = reason.trim()
  return body
}

/**
 * The `PUT /persons/{id}/disbursement` body: empty strings become `null`, and an
 * unset `valid_from` falls back to the day the page is saved — the caller passes
 * `todayIso()`, so this builder stays pure.
 *
 * `swift` and `exchange_house` are NOT sent and the schema no longer accepts them
 * (0611). The two fields that decide where the money lands are copied by the server off
 * the bank and the house the body names, so nothing this form can do puts a BIC on a
 * man's profile that the catalogue does not hold.
 */
export function toDisbursementBody(profile: DisbursementForm, today: string) {
  return {
    channel: profile.channel as (typeof CHANNELS)[number],
    bank_id: profile.bank_id,
    iban: profile.iban || null,
    account_name_en: profile.account_name_en || null,
    exchange_house_id: profile.exchange_house_id,
    wallet_provider: profile.wallet_provider || null,
    wallet_phone: profile.wallet_phone || null,
    valid_from: profile.valid_from || today,
  }
}
