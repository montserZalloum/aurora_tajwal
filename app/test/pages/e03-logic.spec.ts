import { describe, expect, it } from 'vitest'
import { monthRange, toAmendChanges, toCreateBody, type AddForm } from '../../src/pages/employee/E03/logic'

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
  department_id: '',
  job_title_id: 'JT-1',
  attendance_type: 'يوميات',
  pay_rate: '1.2500',
  billing_rate: '',
  effective_from: '2026-05-01',
  effective_to: '',
  overtime_eligible: true,
  is_primary: false,
}

describe('toCreateBody', () => {
  it('coerces empty strings to null on the optional fields', () => {
    const body = toCreateBody(addForm)
    expect(body.department_id).toBeNull()
    expect(body.effective_to).toBeNull()
    expect(body.billing_rate).toBeNull()
    expect(body.site_id).toBe('SITE-1')
    expect(body.pay_rate).toBe('1.2500')
  })
  it('derives pay_rate_kind from the attendance type, hourly when unknown', () => {
    expect(toCreateBody(addForm).pay_rate_kind).toBe('daily')
    expect(toCreateBody({ ...addForm, attendance_type: 'شهري' }).pay_rate_kind).toBe('monthly')
    expect(toCreateBody({ ...addForm, attendance_type: 'شفتات' }).pay_rate_kind).toBe('hourly')
    expect(toCreateBody({ ...addForm, attendance_type: 'مقطوع' }).pay_rate_kind).toBe('monthly')
    expect(toCreateBody({ ...addForm, attendance_type: 'غير معروف' }).pay_rate_kind).toBe('hourly')
  })
})

// ── toAmendChanges — only non-empty rates travel ─────────────────────────────

describe('toAmendChanges', () => {
  it('is empty when neither rate was typed', () => {
    expect(toAmendChanges({ pay_rate: '', billing_rate: '   ' })).toEqual({})
  })
  it('carries only the rates that were typed, trimmed', () => {
    expect(toAmendChanges({ pay_rate: ' 2.2500 ', billing_rate: '' })).toEqual({ pay_rate: '2.2500' })
    expect(toAmendChanges({ pay_rate: '', billing_rate: '3.0000' })).toEqual({ billing_rate: '3.0000' })
    expect(toAmendChanges({ pay_rate: '2.2500', billing_rate: '3.0000' })).toEqual({
      pay_rate: '2.2500', billing_rate: '3.0000',
    })
  })
})
