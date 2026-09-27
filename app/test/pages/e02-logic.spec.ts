import { describe, expect, it } from 'vitest'
import type { PersonRow } from '../../src/api/identity'
import { MASK } from '../../src/api/identity'
import {
  editableValue, makePersonForm, asPercent, reasonedChanges, toDisbursementBody, toPersonBody,
  EMPTY_DISBURSEMENT,
  type PersonForm,
} from '../../src/pages/employee/E02/logic'

/**
 * E-2's pure seam (`app/src/pages/employee/E02/logic.ts`), no DOM: the masked/hidden
 * sentinel rules (PD-26), the digit-shifting percentage (INV-5), and the two
 * request-body builders `handleSave` now calls. The fixture copies the shape of
 * `e02.spec.tsx`'s `atwilForHr`; the DOM-level spec is unchanged and still pins the
 * bodies field-for-field end to end.
 */

// ── fixture — the shape e02.spec.tsx serves, defaulted ───────────────────────

const basePerson: PersonRow = {
  id: '01PERSON000000000000ATWIL',
  legal_entity_id: 'TAJWAL',
  master_job_number: '82401',
  name_ar: 'عتويل علي سالم',
  name_en: null,
  national_id: '9990000002',
  passport_no: null,
  nationality_id: '01NATIONALITY000000000JOR',
  hire_date: '2026-05-01',
  birth_date: '1984-03-11',
  gender: 'male',
  status: 'active',
  ss_registered_wage: '600.0000',
  ss_enrolled: true,
  ss_enrolled_from: '2026-05-01',
  ss_number: 'SS-82401',
  fingerprint_exempt: false,
  primary_contract_id: '01CONTRACT0000000ATWIL001',
  phone: '0790000002',
  notes: null,
  merged_into_person_id: null,
  merged: false,
  archived_at: null,
  created_at: '2026-05-01T06:00:00.000Z',
}

const fullForm: PersonForm = {
  name_ar: 'عتويل علي سالم',
  name_en: '',
  hire_date: '2026-05-01',
  gender: 'male',
  nationality_id: '',
  status: 'active',
  ss_enrolled: true,
  ss_enrolled_from: '',
  ss_number: '',
  fingerprint_exempt: false,
  phone: '',
  notes: '',
}

// ── asPercent — INV-5: by digits, never by arithmetic ────────────────────────

describe('asPercent', () => {
  it.each([
    ['0.0750', '7.50'],
    ['0.1425', '14.25'],
    ['1', '100.00'],
    ['0.005', '0.50'],
    ['0', '0.00'],
    ['0.1', '10.00'],
  ])('%s → %s', (rate, expected) => {
    expect(asPercent(rate)).toBe(expected)
  })
})

// ── editableValue — the three states of a sensitive field ────────────────────

describe('editableValue', () => {
  it('hidden (key absent) stays undefined', () => {
    expect(editableValue(undefined)).toBeUndefined()
  })
  it('the masked sentinel stays undefined — it is never put in an editable control', () => {
    expect(editableValue(MASK)).toBeUndefined()
  })
  it('null becomes the empty string an input can hold', () => {
    expect(editableValue(null)).toBe('')
  })
  it('a real value passes through unchanged', () => {
    expect(editableValue('x')).toBe('x')
  })
})

// ── makePersonForm ───────────────────────────────────────────────────────────

describe('makePersonForm', () => {
  it('turns nullable fields into empty strings', () => {
    const form = makePersonForm({ ...basePerson, name_en: null, ss_number: null, phone: null, notes: null })
    expect(form.name_en).toBe('')
    expect(form.ss_number).toBe('')
    expect(form.phone).toBe('')
    expect(form.notes).toBe('')
  })
  it("carries the nationality id, and '' when none is recorded", () => {
    expect(makePersonForm(basePerson).nationality_id).toBe('01NATIONALITY000000000JOR')
    expect(makePersonForm({ ...basePerson, nationality_id: null }).nationality_id).toBe('')
  })
  it("defaults gender to 'male' when the row has none", () => {
    expect(makePersonForm({ ...basePerson, gender: null }).gender).toBe('male')
  })
  it('a masked national_id is undefined in the form, never the sentinel', () => {
    const form = makePersonForm({ ...basePerson, national_id: MASK, _masked: { national_id: true } })
    expect(form.national_id).toBeUndefined()
  })
})

// ── toPersonBody ─────────────────────────────────────────────────────────────

describe('toPersonBody', () => {
  it('coerces empty strings to null on the nullable fields', () => {
    const body = toPersonBody(fullForm)
    expect(body.name_en).toBeNull()
    expect(body.ss_number).toBeNull()
    expect(body.phone).toBeNull()
    expect(body.notes).toBeNull()
    expect(body.nationality_id).toBeNull()
    expect(body.name_ar).toBe('عتويل علي سالم')
    expect(body.ss_enrolled).toBe(true)
  })
  it('carries the masked keys ONLY when the form field is not undefined', () => {
    const without = toPersonBody(fullForm)
    expect('national_id' in without).toBe(false)
    expect('passport_no' in without).toBe(false)
    expect('birth_date' in without).toBe(false)

    const withKeys = toPersonBody({ ...fullForm, national_id: '9990000002', passport_no: '', birth_date: '1984-03-11' })
    expect(withKeys.national_id).toBe('9990000002')
    expect(withKeys.passport_no).toBeNull()
    expect(withKeys.birth_date).toBe('1984-03-11')
  })
  it('keeps the key order the page built', () => {
    expect(Object.keys(toPersonBody({ ...fullForm, national_id: 'x', passport_no: 'y', birth_date: 'z', ss_registered_wage: '1' }))).toEqual([
      'name_ar', 'name_en', 'hire_date', 'gender', 'nationality_id', 'status', 'ss_enrolled', 'ss_enrolled_from',
      'ss_number', 'fingerprint_exempt', 'phone', 'notes', 'national_id', 'passport_no', 'birth_date',
      'ss_registered_wage',
    ])
  })
  it('sends the registered SS wage only when the caller may edit it (E2E-007, PD-26)', () => {
    expect('ss_registered_wage' in toPersonBody(fullForm)).toBe(false)
    expect(toPersonBody({ ...fullForm, ss_registered_wage: ' 763.0000 ' }).ss_registered_wage).toBe('763.0000')
    expect(toPersonBody({ ...fullForm, ss_registered_wage: '' }).ss_registered_wage).toBeNull()
    expect(makePersonForm(basePerson).ss_registered_wage).toBe('600.0000')
    expect(makePersonForm({ ...basePerson, ss_registered_wage: '•••' }).ss_registered_wage).toBeUndefined()
    expect(makePersonForm({ ...basePerson, ss_registered_wage: null }).ss_registered_wage).toBe('')
  })
  it('names the pay-affecting fields an edit changed, ignoring a NUMERIC scale (QA-165)', () => {
    const base = makePersonForm(basePerson)
    expect(reasonedChanges(base, { ...base, name_en: 'x' })).toEqual([])
    expect(reasonedChanges(base, { ...base, ss_registered_wage: '600' })).toEqual([])
    expect(reasonedChanges(base, { ...base, ss_registered_wage: '650', hire_date: '2026-05-02' })).toEqual([
      'ss_registered_wage', 'hire_date',
    ])
    expect(toPersonBody(fullForm, '  سبب  ').reason).toBe('سبب')
    expect('reason' in toPersonBody(fullForm, '   ')).toBe(false)
  })
  it('round-trips the SS enrolment date, an empty one as null (QA-157)', () => {
    expect(makePersonForm(basePerson).ss_enrolled_from).toBe('2026-05-01')
    expect(toPersonBody({ ...fullForm, ss_enrolled_from: '2026-05-01' }).ss_enrolled_from).toBe('2026-05-01')
    expect(toPersonBody(fullForm).ss_enrolled_from).toBeNull()
  })
})

// ── toDisbursementBody ───────────────────────────────────────────────────────

describe('toDisbursementBody', () => {
  it('coerces the empty strings to null', () => {
    const body = toDisbursementBody({ ...EMPTY_DISBURSEMENT, channel: 'bank' }, '2026-09-19')
    expect(body.iban).toBeNull()
    expect(body.account_name_en).toBeNull()
    expect(body.wallet_provider).toBeNull()
    expect(body.wallet_phone).toBeNull()
    expect(body.bank_id).toBeNull()
    expect(body.exchange_house_id).toBeNull()
  })

  /**
   * 0611. The BIC and the house's name are the server's to write, off the reference row
   * the body names — so a body that carried either could only offer to disagree with the
   * catalogue, and `upsertDisbursementProfileSchema` no longer has a key for one. The
   * assertion is on the KEYS, not on the values: a builder that sent `swift: null` would
   * satisfy every value-level check and still be sending the field.
   */
  it('sends the reference and never the derived coordinates', () => {
    const body = toDisbursementBody(
      {
        ...EMPTY_DISBURSEMENT,
        channel: 'bank',
        bank_id: '01JBANKAHLI0000000000000001',
        iban: 'JO94CBJO0010000000000131000302',
      },
      '2026-09-19',
    )
    expect(Object.keys(body)).not.toContain('swift')
    expect(Object.keys(body)).not.toContain('exchange_house')
    expect(body.bank_id).toBe('01JBANKAHLI0000000000000001')
  })

  it('sends the chosen house by id, for an exchange-house transfer', () => {
    const body = toDisbursementBody(
      { ...EMPTY_DISBURSEMENT, channel: 'exchange_house', exchange_house_id: '01JEXHALW000000000000000001' },
      '2026-09-19',
    )
    expect(body.exchange_house_id).toBe('01JEXHALW000000000000000001')
    expect(Object.keys(body)).not.toContain('exchange_house')
  })
  it('falls back to today when valid_from is unset, and keeps it when set', () => {
    expect(toDisbursementBody({ ...EMPTY_DISBURSEMENT, channel: 'cash' }, '2026-09-19').valid_from).toBe('2026-09-19')
    expect(
      toDisbursementBody({ ...EMPTY_DISBURSEMENT, channel: 'cash', valid_from: '2026-01-01' }, '2026-09-19').valid_from,
    ).toBe('2026-01-01')
  })
})
