import { describe, expect, it } from 'vitest'
import type { AttendanceSegment } from '@tajwal/contracts'
import { ammanClockOf, ammanDateOf, draftOfSegment } from '../../src/pages/attendance/segment-rows'

describe('segment instant formatting', () => {
  it('renders the same Amman clock from UTC Z and explicit +03:00 instants', () => {
    expect(ammanClockOf('2026-09-30T16:00:00.000Z')).toBe('19:00')
    expect(ammanClockOf('2026-09-30T19:00:00+03:00')).toBe('19:00')
  })

  it('uses the Amman calendar date when 00:30 is still the previous UTC day', () => {
    expect(ammanDateOf('2026-09-30T21:30:00.000Z')).toBe('2026-10-01')
    expect(ammanClockOf('2026-09-30T21:30:00.000Z')).toBe('00:30')
  })

  it('preserves the ends-next-day flag for equal Amman clocks on a 24-hour segment', () => {
    const segment: AttendanceSegment = {
      pair_id: '01PAIR000000000000CLOCK1',
      in_at: '2026-09-30T21:30:00.000Z',
      out_at: '2026-10-01T21:30:00.000Z',
      origin: 'supervisor_typed',
      crosses_midnight: true,
    }
    expect(draftOfSegment(segment)).toEqual({
      in_at: '00:30', out_at: '00:30', ends_next_day: true, starts_next_day: false,
    })
  })
})
