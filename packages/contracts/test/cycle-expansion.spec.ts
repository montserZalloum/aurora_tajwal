import { describe, expect, it } from 'vitest'
import { boundaryDayWindow, expandCycle, type CycleShiftWindow } from '../src/index.js'

/**
 * The generator's pure walk, asserted on Phosphate's own shapes. R-2's 28-day preview and
 * `POST /cycles/{id}/generate` both call `expandCycle`, so these cases pin what BOTH show.
 */

const DAY: CycleShiftWindow = {
  window_start: '06:00:00',
  window_end: '18:00:00',
  handover_moment: '12:00:00',
  nominal_seconds: 43_200,
}
// 18:00 is the window's own START: the arriving crew takes the whole shift, nothing is halved.
const NIGHT: CycleShiftWindow = {
  window_start: '18:00:00',
  window_end: '06:00:00',
  handover_moment: '18:00:00',
  nominal_seconds: 43_200,
}
const shifts = new Map<string, CycleShiftWindow>([
  ['DAY', DAY],
  ['NIGHT', NIGHT],
])
const ANCHOR = '2026-01-04' // a Sunday; 2026-09-13 is 252 = 18 × 14 days later

const morningCycle = (from: string, to: string, crewOffset = 0) =>
  expandCycle({
    anchorDate: ANCHOR,
    cycleLengthDays: 14,
    sequence: [
      { shift_type_id: 'DAY', days: 7 },
      { shift_type_id: null, days: 7 },
    ],
    crewOffset,
    shifts,
    from,
    to,
  })

const nightCycle = (from: string, to: string) =>
  expandCycle({
    anchorDate: ANCHOR,
    cycleLengthDays: 14,
    sequence: [
      { shift_type_id: 'NIGHT', days: 7 },
      { shift_type_id: null, days: 7 },
    ],
    crewOffset: 0,
    shifts,
    from,
    to,
  })

const hours = (days: { seconds: number }[]) => days.map((d) => d.seconds / 3600)

describe('expandCycle — the morning block (06:00–18:00, handover 12:00)', () => {
  const days = morningCycle('2026-09-13', '2026-09-26') // one full 14-day cycle from position 0
  const byDate = new Map(days.map((d) => [d.date, d]))

  it('the entry Sunday is the arriving half: 6 h, 12:00–18:00', () => {
    const entry = byDate.get('2026-09-13')!
    expect(entry).toMatchObject({ day_kind: 'work', seconds: 21_600, boundary_split: true, boundary_role: 'incoming', shift_type_id: 'DAY' })
    expect(boundaryDayWindow(DAY, entry.boundary_role)).toEqual({ start: '12:00:00', end: '18:00:00' })
  })

  it('the six days between are whole 12 h shifts', () => {
    const interior = days.filter((d) => d.date >= '2026-09-14' && d.date <= '2026-09-19')
    expect(interior).toHaveLength(6)
    for (const d of interior) {
      expect(d).toMatchObject({ day_kind: 'work', seconds: 43_200, boundary_split: false, boundary_role: null })
    }
  })

  it('the exit Sunday is the leaving half: 6 h, 06:00–12:00, on the first rest-segment day', () => {
    const exit = byDate.get('2026-09-20')!
    expect(exit).toMatchObject({ day_kind: 'work', seconds: 21_600, boundary_split: true, boundary_role: 'outgoing', shift_type_id: 'DAY' })
    expect(boundaryDayWindow(DAY, exit.boundary_role)).toEqual({ start: '06:00:00', end: '12:00:00' })
  })

  it('the six days after the exit are rest: 0 h, no shift', () => {
    const rest = days.filter((d) => d.date >= '2026-09-21')
    expect(rest).toHaveLength(6)
    for (const d of rest) {
      expect(d).toMatchObject({ day_kind: 'rest', seconds: 0, shift_type_id: null, boundary_split: false, boundary_role: null })
    }
  })

  it('a block is worth 84 h: 6 + 6 × 12 + 6', () => {
    expect(hours(days).reduce((a, b) => a + b, 0)).toBe(84)
  })

  it('the phase runs backwards from the anchor — dates before it are the same cycle, not a gap', () => {
    // 2026-07-05 is 182 = 13 × 14 days after the anchor: position 0, an entry Sunday. The four
    // days before it are positions 10–13: rest.
    expect(hours(morningCycle('2026-07-01', '2026-07-05'))).toEqual([0, 0, 0, 0, 6])
  })

  it('a crew at offset 7 is the mirror: it leaves on the Sunday the other arrives', () => {
    const a = morningCycle('2026-09-13', '2026-09-13')[0]!
    const b = morningCycle('2026-09-13', '2026-09-13', 7)[0]!
    expect(a.boundary_role).toBe('incoming')
    expect(b.boundary_role).toBe('outgoing')
    expect(a.seconds + b.seconds).toBe(DAY.nominal_seconds)
  })
})

describe('expandCycle — the night block (18:00–06:00, handover on the window start)', () => {
  const days = nightCycle('2026-09-13', '2026-09-26')

  it('transfers whole: the entry day is a full 12 h night with no split or role', () => {
    expect(days[0]).toMatchObject({ day_kind: 'work', seconds: 43_200, boundary_split: false, boundary_role: null, shift_type_id: 'NIGHT' })
  })

  it('leaves no exit half: the day after the block is plain rest', () => {
    expect(days[7]).toMatchObject({ day_kind: 'rest', seconds: 0, boundary_split: false, boundary_role: null, shift_type_id: null })
    expect(hours(days)).toEqual([12, 12, 12, 12, 12, 12, 12, 0, 0, 0, 0, 0, 0, 0])
  })

  it('has no boundary-day window to show: every day is the whole shift window', () => {
    expect(boundaryDayWindow(NIGHT, null)).toEqual({ start: '18:00:00', end: '06:00:00' })
  })
})

describe('expandCycle — a shift with no handover never splits', () => {
  it('works 8 h on every work day and rests after the block', () => {
    const shift: CycleShiftWindow = { window_start: '07:00:00', window_end: '15:00:00', handover_moment: null, nominal_seconds: 28_800 }
    const days = expandCycle({
      anchorDate: '2026-01-04',
      cycleLengthDays: 7,
      sequence: [
        { shift_type_id: 'CEM', days: 6 },
        { shift_type_id: null, days: 1 },
      ],
      crewOffset: 0,
      shifts: new Map([['CEM', shift]]),
      from: '2026-01-04',
      to: '2026-01-10',
    })
    expect(hours(days)).toEqual([8, 8, 8, 8, 8, 8, 0])
    expect(days.every((d) => d.boundary_role === null)).toBe(true)
  })
})
