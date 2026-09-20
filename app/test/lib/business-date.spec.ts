import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { businessToday, currentPeriod, shiftPeriod, toBusinessDate } from '../../src/lib/business-date'
import { fmtDate, fmtDateTime } from '../../src/lib/format'

const originalTimezone = process.env.TZ

const boundaryCases = [
  ['2026-08-31T20:59:59Z', '2026-08-31', '2026-08'],
  ['2026-08-31T21:00:00Z', '2026-09-01', '2026-09'],
  ['2026-08-31T22:30:00Z', '2026-09-01', '2026-09'],
  ['2026-09-01T00:30:00Z', '2026-09-01', '2026-09'],
] as const

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  if (originalTimezone === undefined) delete process.env.TZ
  else process.env.TZ = originalTimezone
  vi.useRealTimers()
})

describe.each(['UTC', 'America/New_York'])('business dates do not depend on the host timezone (%s)', (hostTimezone) => {
  it.each(boundaryCases)('maps %s to the Amman date and month', (instant, expectedDate, expectedPeriod) => {
    process.env.TZ = hostTimezone
    vi.setSystemTime(new Date(instant))

    expect(businessToday()).toBe(expectedDate)
    expect(currentPeriod()).toBe(expectedPeriod)
    expect(toBusinessDate(new Date(instant))).toBe(expectedDate)
  })
})

describe('shiftPeriod', () => {
  it('normalises month steppers across year boundaries without Date arithmetic', () => {
    expect(shiftPeriod('2026-01', -1)).toBe('2025-12')
    expect(shiftPeriod('2025-12', 1)).toBe('2026-01')
    expect(shiftPeriod('2026-03', -5)).toBe('2025-10')
    expect(shiftPeriod('2025-11', 14)).toBe('2027-01')
  })
})

describe.each(['UTC', 'America/New_York'])('date formatters do not depend on the host timezone (%s)', (hostTimezone) => {
  const instantIso = '2026-08-31T22:30:00Z'
  const instant = new Date(instantIso)

  it('formats Date and instant strings in Amman', () => {
    process.env.TZ = hostTimezone

    expect(fmtDateTime(instant)).toBe('01/09/2026 01:30')
    expect(fmtDateTime(instantIso)).toBe('01/09/2026 01:30')
  })

  it('formats instant dates in Amman', () => {
    process.env.TZ = hostTimezone

    expect(fmtDate(instant)).toBe('01/09/2026')
    expect(fmtDate(instantIso)).toBe('01/09/2026')
  })

  it('preserves date-only formatting', () => {
    process.env.TZ = hostTimezone

    expect(fmtDate('2026-08-31')).toBe('31/08/2026')
  })
})
