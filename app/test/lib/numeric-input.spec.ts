import { describe, expect, it } from 'vitest'
import { normalizeDecimalInput, toAsciiDigits } from '../../src/lib/numeric-input'

describe('toAsciiDigits', () => {
  it.each([
    ['٠١٢٣٤٥٦٧٨٩', '0123456789'],
    ['۰۱۲۳۴۵۶۷۸۹', '0123456789'],
    ['٣٫٥', '3.5'],
    ['١٬٢٥٠', '1250'],
    ['3.5', '3.5'],
    ['', ''],
  ])('folds %s to %s', (input, expected) => {
    expect(toAsciiDigits(input)).toBe(expected)
  })

  it('leaves everything that is not a digit or separator alone', () => {
    expect(toAsciiDigits('رقم ٧ من abc')).toBe('رقم 7 من abc')
  })
})

describe('normalizeDecimalInput', () => {
  it.each([
    ['٣٫٥', '3.5'],
    ['٣.٢٥٠٠', '3.2500'],
    ['3.5', '3.5'],
    ['2.', '2.'],
    ['.5', '.5'],
    ['', ''],
  ])('keeps %s as the decimal %s', (input, expected) => {
    expect(normalizeDecimalInput(input)).toBe(expected)
  })

  it('drops letters, signs, spaces and a second decimal point', () => {
    expect(normalizeDecimalInput('3a.5')).toBe('3.5')
    expect(normalizeDecimalInput('-3.5')).toBe('3.5')
    expect(normalizeDecimalInput('+3.5')).toBe('3.5')
    expect(normalizeDecimalInput('3.5.7')).toBe('3.57')
    expect(normalizeDecimalInput(' 3 . 5 ')).toBe('3.5')
    expect(normalizeDecimalInput('1e3')).toBe('13')
  })
})
