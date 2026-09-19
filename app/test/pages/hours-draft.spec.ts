import { describe, expect, it } from 'vitest'
import { parseHoursDraft, HOURS_INVALID_AR, HOURS_RANGE_AR } from '../../src/pages/attendance/hours-draft'

/**
 * `parseHoursDraft` — the one hours parser T-1's F2 editor, T-2's cell commit and
 * modal, and T-3's editor share (`app/src/pages/attendance/hours-draft.ts`). The
 * refusal strings are pinned BOTH ways: the behavioural cases assert through the
 * named exports the pages use, and two literal assertions pin the exact Arabic
 * wording a user reads — a wording change fails here.
 */
describe('parseHoursDraft', () => {
  it('exports the exact refusal wording the pages show', () => {
    expect(HOURS_INVALID_AR).toBe('قيمة ساعات غير صالحة — أدخل وقتاً عشرياً مثل 8 أو 7.5')
    expect(HOURS_RANGE_AR).toBe('القيمة يجب أن تكون بين 0 و 24 ساعة')
  })

  it('parses whole hours into seconds', () => {
    expect(parseHoursDraft('8')).toEqual({ ok: true, seconds: { seconds: 28800 } })
  })

  it('parses fractional hours into seconds', () => {
    expect(parseHoursDraft('7.5')).toEqual({ ok: true, seconds: { seconds: 27000 } })
  })

  it('refuses unparsable text with the invalid-hours string', () => {
    expect(parseHoursDraft('abc')).toEqual({ ok: false, error: HOURS_INVALID_AR })
  })

  it('refuses a value past 24 hours with the range string', () => {
    expect(parseHoursDraft('25')).toEqual({ ok: false, error: HOURS_RANGE_AR })
  })

  it('refuses a negative value with the range string — «-1» PARSES (to -3600 s); the range check, not the parser, refuses it', () => {
    expect(parseHoursDraft('-1')).toEqual({ ok: false, error: HOURS_RANGE_AR })
  })

  it('accepts exactly 24 hours — the MANUAL_ENTRY_MAX_SECONDS boundary is inclusive', () => {
    expect(parseHoursDraft('24')).toEqual({ ok: true, seconds: { seconds: 86400 } })
  })
})
