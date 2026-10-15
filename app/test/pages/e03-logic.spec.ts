import { describe, expect, it } from 'vitest'
import type { ContractOverlapRef } from '@tajwal/contracts'
import {
  LUMP_SUM_DEFAULT_RATE_KIND, emptyAddAllowanceForm, monthRange, overlapIndicatorFor,
  overtimeAllowedFor, payRateKindFor, payRateKindIsLocked, shapeCorrectionsFor, toAmendChanges, toCreateBody,
  type AddForm,
} from '../../src/pages/employee/E03/logic'

/**
 * E-3's pure seam (`app/src/pages/employee/E03/logic.ts`), no DOM: the month-axis
 * clipping the timeline renders with, and the two request-body builders `submitAdd`
 * and `submitAmend` now call. The DOM-level spec (`e03.spec.tsx`) is unchanged and
 * still pins the POST/amend bodies end to end.
 */

const YEAR = 2026

// ── monthRange — clip [from, to) to the page's 12-month axis ─────────────────

describe('monthRange', () => {
  it.each<[string, string | null, [number, number]]>([
    // from
    ['2025-06-01', null, [1, 12]],       // from before the year → 1
    ['2027-03-01', null, [12, 12]],      // from after the year → 12
    ['2026-04-10', null, [4, 12]],       // from inside → its month
    // to
    ['2026-01-01', null, [1, 12]],       // open-ended to → 12
    ['2026-01-01', '2025-12-31', [1, 1]],  // to before the year → 1
    ['2026-01-01', '2027-01-01', [1, 12]], // to after the year → 12
    ['2026-01-01', '2026-09-30', [1, 9]],  // to inside → its month
    // year boundaries
    ['2025-12-31', '2027-01-01', [1, 12]],
  ])('(%s, %s) → %j', (from, to, expected) => {
    expect(monthRange(from, to, YEAR)).toEqual(expected)
  })
})

// ── toCreateBody ─────────────────────────────────────────────────────────────

const addForm: AddForm = {
  site_id: 'SITE-1',
  work_package_id: '',
  device_work_code: '',
  department_id: '',
  job_title_id: 'JT-1',
  grade_id: '',
  attendance_type: 'يوميات',
  pay_rate: '1.2500',
  pay_rate_kind: LUMP_SUM_DEFAULT_RATE_KIND,
  effective_from: '2026-05-01',
  effective_to: '',
  overtime_eligible: true,
  is_primary: false,
  allowance: emptyAddAllowanceForm(),
}

describe('toCreateBody', () => {
  it('coerces empty strings to null on the optional fields', () => {
    const body = toCreateBody(addForm)
    expect(body.department_id).toBeNull()
    expect(body.effective_to).toBeNull()
    expect(body.billing_rate).toBeNull()
    expect(body.site_id).toBe('SITE-1')
    expect(body.pay_rate).toBe('1.2500')
    expect(body.grade_id).toBeNull()
  })
  it('sends the selected grade, while an empty selector leaves the contract ungraded', () => {
    expect(toCreateBody({ ...addForm, grade_id: 'GRADE-A' }).grade_id).toBe('GRADE-A')
    expect(toCreateBody(addForm).grade_id).toBeNull()
  })
  it('sends the optional device work code the operator entered', () => {
    const body = toCreateBody({ ...addForm, device_work_code: 'CEMO05-07' } as AddForm & { device_work_code: string })
    expect(body.device_work_code).toBe('CEMO05-07')
  })
  it('derives pay_rate_kind from the three attendance types the client ruled', () => {
    // «ما رح يكون شهري ويكون ريته يومي» (call of 21 Sep). The three below are his own
    // answers; the form cannot send any other pair for them, and the server refuses it
    // too — `contractShapeIssues` is the same rule on the other side of the wire.
    expect(toCreateBody(addForm).pay_rate_kind).toBe('daily')
    expect(toCreateBody({ ...addForm, attendance_type: 'شهري' }).pay_rate_kind).toBe('monthly')
    expect(toCreateBody({ ...addForm, attendance_type: 'شفتات' }).pay_rate_kind).toBe('monthly')
  })

  it('sends the operator\'s own choice for مقطوع, which the client has not ruled', () => {
    // The old map answered `monthly` here and the seed generator answered `ساعة` — two
    // guesses, written down, disagreeing. Until the client rules it the form carries
    // whatever the operator selected and invents nothing.
    const lumpSum = { ...addForm, attendance_type: 'مقطوع', overtime_eligible: false } as AddForm
    expect(toCreateBody({ ...lumpSum, pay_rate_kind: 'hourly' }).pay_rate_kind).toBe('hourly')
    expect(toCreateBody({ ...lumpSum, pay_rate_kind: 'monthly' }).pay_rate_kind).toBe('monthly')
    expect(toCreateBody({ ...lumpSum, pay_rate_kind: 'daily' }).pay_rate_kind).toBe('daily')
  })

  it('never claims overtime on a مقطوع contract, whatever the box said', () => {
    // «في إشي اسمه مقطوع عندي مش مسموح له عمل إضافي». The form unticks the box when the
    // type changes; this is the second belt, for a form state that arrived any other way.
    const body = toCreateBody({ ...addForm, attendance_type: 'مقطوع', overtime_eligible: true })
    expect(body.overtime_eligible).toBe(false)
    expect(toCreateBody({ ...addForm, overtime_eligible: true }).overtime_eligible).toBe(true)
  })

  it('states no sale price at all, because that is not HR\'s to state', () => {
    // «بالعقد نفسه الـ HR ما له دخل يحط قديش بايع البوزيشن». The keys are present and
    // null rather than absent: the screen is SAYING it set no price.
    const body = toCreateBody(addForm)
    expect(body.billing_rate).toBeNull()
    expect(body.billing_title_id).toBeNull()
  })
  it('sends a selected work package and null when the optional selector is empty', () => {
    expect(toCreateBody({ ...addForm, work_package_id: 'WP-1' }).work_package_id).toBe('WP-1')
    expect(toCreateBody(addForm).work_package_id).toBeNull()
  })
})

describe('payRateKindIsLocked and overtimeAllowedFor', () => {
  it.each(['شهري', 'يوميات', 'شفتات'])('locks the unit on %s', (attendanceType) => {
    expect(payRateKindIsLocked(attendanceType)).toBe(true)
  })

  it('leaves the unit open on مقطوع and on a type it does not know', () => {
    expect(payRateKindIsLocked('مقطوع')).toBe(false)
    expect(payRateKindIsLocked('غير معروف')).toBe(false)
    // An unknown type falls through to the operator's choice rather than to a default:
    // the old code answered `hourly` for anything it did not recognise, which is a rate
    // unit invented for a contract nobody had described.
    expect(payRateKindFor('غير معروف', 'daily')).toBe('daily')
  })

  it('allows overtime everywhere but مقطوع', () => {
    expect(overtimeAllowedFor('مقطوع')).toBe(false)
    for (const attendanceType of ['شهري', 'يوميات', 'شفتات']) {
      expect(overtimeAllowedFor(attendanceType)).toBe(true)
    }
  })
})

describe('shapeCorrectionsFor', () => {
  it('names the ruled unit when the stored one breaks the rule', () => {
    expect(shapeCorrectionsFor(legacyShifts)).toEqual({ pay_rate_kind: 'monthly' })
  })
  it('withdraws overtime eligibility from a legacy مقطوع row, and never guesses its unit', () => {
    expect(shapeCorrectionsFor(legacyLumpSum)).toEqual({ overtime_eligible: false })
    expect(shapeCorrectionsFor({ ...legacyLumpSum, pay_rate_kind: 'hourly', overtime_eligible: false })).toEqual({})
  })
  it('is empty when the row obeys both rules', () => {
    expect(shapeCorrectionsFor(dailyContract)).toEqual({})
    expect(shapeCorrectionsFor({ ...legacyShifts, pay_rate_kind: 'monthly' })).toEqual({})
  })
})

// ── toAmendChanges — only non-empty rates travel ─────────────────────────────

const dailyContract = { attendance_type: 'يوميات', pay_rate_kind: 'daily' as const, overtime_eligible: true }
/** E2E-011: written while the rule still said شفتات ⇒ ساعة (superseded 26 Sep). */
const legacyShifts = { attendance_type: 'شفتات', pay_rate_kind: 'hourly' as const, overtime_eligible: true }
/** A مقطوع row still overtime-eligible from before the 21 Sep rule. */
const legacyLumpSum = { attendance_type: 'مقطوع', pay_rate_kind: 'monthly' as const, overtime_eligible: true }

describe('toAmendChanges', () => {
  it('is empty when no rate was typed', () => {
    expect(toAmendChanges({ pay_rate: '   ', contract: dailyContract })).toEqual({})
  })
  it('carries the pay rate that was typed, trimmed', () => {
    expect(toAmendChanges({ pay_rate: ' 2.2500 ', contract: dailyContract })).toEqual({ pay_rate: '2.2500' })
  })
  it('allows a first-day correction to carry only pay rate, package, and grade', () => {
    expect(toAmendChanges({
      correction_from_start: true,
      pay_rate: ' 25.0000 ',
      work_package_id: 'WP-OTHER',
      work_package_changed: true,
      grade_id: 'GRADE-B',
      grade_changed: true,
      contract: legacyShifts,
    })).toEqual({ pay_rate: '25.0000', work_package_id: 'WP-OTHER', grade_id: 'GRADE-B' })
    expect(toAmendChanges({
      correction_from_start: true, pay_rate: '', work_package_id: 'WP-1',
      work_package_changed: true, contract: legacyShifts,
    })).toEqual({ work_package_id: 'WP-1' })
    expect(toAmendChanges({
      correction_from_start: true, pay_rate: '', work_package_id: null,
      work_package_changed: true, contract: legacyShifts,
    })).toEqual({ work_package_id: null })
    expect(toAmendChanges({ correction_from_start: true, pay_rate: '', contract: legacyShifts })).toEqual({})
  })
  it('leaves an untouched grade unnamed, sends a changed grade, and allows an explicit clear', () => {
    expect(toAmendChanges({ pay_rate: '', grade_id: 'GRADE-A', grade_changed: false, contract: dailyContract }))
      .not.toHaveProperty('grade_id')
    expect(toAmendChanges({ pay_rate: '', grade_id: 'GRADE-B', grade_changed: true, contract: dailyContract }))
      .toEqual({ grade_id: 'GRADE-B' })
    expect(toAmendChanges({ pay_rate: '', grade_id: '', grade_changed: true, contract: dailyContract }))
      .toEqual({ grade_id: null })
  })
  it('corrects a legacy شفتات/hourly unit to monthly alongside a new rate (E2E-011)', () => {
    // The server checks the MERGED successor; an inherited `hourly` is refused.
    expect(toAmendChanges({ pay_rate: '800.0000', contract: legacyShifts })).toEqual({
      pay_rate: '800.0000',
      pay_rate_kind: 'monthly',
    })
  })
  it('lets the unit correction alone be the amendment (E2E-011)', () => {
    expect(toAmendChanges({ pay_rate: '', contract: legacyShifts })).toEqual({ pay_rate_kind: 'monthly' })
  })
  it('withdraws a legacy مقطوع row\'s overtime eligibility alongside a new rate', () => {
    expect(toAmendChanges({ pay_rate: '700.0000', contract: legacyLumpSum })).toEqual({
      pay_rate: '700.0000',
      overtime_eligible: false,
    })
  })
  it('never names the sale rate, so an amendment cannot disturb it', () => {
    // `successorFieldsFrom` copies the predecessor's value for every key `changes` does
    // not name. The ABSENCE of `billing_rate` here is therefore what carries the
    // commercial side's number onto the successor row untouched.
    expect(toAmendChanges({ pay_rate: '2.2500', contract: dailyContract })).not.toHaveProperty('billing_rate')
  })
})

// ── overlapIndicatorFor — the PERSISTENT overlap badge ───────────────────────
//
// The fact under test is a lifetime, not a rule: `warnings[]` answers one save and is
// gone on reload, `overlaps[]` is read off the stored rows every time. Everything below
// is built from a LIST payload with no save anywhere near it, which is the only way to
// assert that.

const otherSite: ContractOverlapRef = {
  contract_id: '01CONTRACT00000ZAIDSUCT1',
  code: 'overlap_other_site',
  site_id: 'ST-PHOS',
  site_name_ar: 'موقع الفوسفات',
  department_name_ar: 'الشافطة',
  job_title_ar: 'مشغّل معدّات',
  effective_from: '2026-01-01',
  effective_to: null,
}

const sameSite: ContractOverlapRef = {
  contract_id: '01CONTRACT0000ZAIDTHIRD1',
  code: 'overlap_same_site',
  site_id: 'ST-CEM',
  site_name_ar: 'موقع الإسمنت',
  department_name_ar: 'المختبر',
  job_title_ar: 'مشغّل معدّات',
  effective_from: '2026-05-01',
  effective_to: '2026-06-30',
}

describe('overlapIndicatorFor', () => {
  it('says nothing when the read did not compute overlaps', () => {
    // `undefined` is the org-side list and the single-contract read, which do not ask.
    expect(overlapIndicatorFor({})).toBeNull()
  })

  it('says nothing when the read computed overlaps and there are none', () => {
    // `[]` is a DIFFERENT fact from `undefined` and must render the same way: silence.
    expect(overlapIndicatorFor({ overlaps: [] })).toBeNull()
  })

  it('carries A3 vocabulary for an overlap at another site', () => {
    const indicator = overlapIndicatorFor({ overlaps: [otherSite] })
    expect(indicator?.code).toBe('overlap_other_site')
    expect(indicator?.label).toBe('عقد متداخل — موقع آخر')
    expect(indicator?.count).toBe(1)
  })

  it('carries A2 vocabulary for an overlap at the same site', () => {
    const indicator = overlapIndicatorFor({ overlaps: [sameSite] })
    expect(indicator?.code).toBe('overlap_same_site')
    expect(indicator?.label).toBe('عقد متداخل — نفس الموقع')
  })

  it('reports the widest kind once rather than one badge per overlapping contract', () => {
    // A man on three posts would otherwise carry two badges saying the same word, and
    // «من أي موقع يُدفع له؟» is the bigger of the two questions, so it is the one asked.
    const indicator = overlapIndicatorFor({ overlaps: [sameSite, otherSite] })
    expect(indicator?.code).toBe('overlap_other_site')
    expect(indicator?.count).toBe(2)
  })

  it('answers «مع أي عقد؟» in the detail, one line per overlapping contract', () => {
    const detail = overlapIndicatorFor({ overlaps: [sameSite, otherSite] })?.detail ?? ''
    expect(detail.split('\n')).toHaveLength(2)
    expect(detail).toContain('مشغّل معدّات · موقع الإسمنت · المختبر')
    expect(detail).toContain('من 01/05/2026 إلى 30/06/2026')
    expect(detail).toContain('من 01/01/2026 — مستمر')
  })

  it('never names the opaque contract id, which is a wire key and not a label', () => {
    const detail = overlapIndicatorFor({ overlaps: [sameSite, otherSite] })?.detail ?? ''
    expect(detail).not.toContain(sameSite.contract_id)
    expect(detail).not.toContain(otherSite.contract_id)
  })
})
