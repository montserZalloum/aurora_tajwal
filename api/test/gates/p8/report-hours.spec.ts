import { Hours } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { reportHoursFromSeconds } from '../../../src/surfaces/reporting/query-builder.service.js'

describe('P8 report hours projection', () => {
  it.each(['30000', '1'])('converts %s integer seconds to exact decimal hours', (seconds) => {
    const expected = Hours.fromSeconds(Number(seconds)).toDecimalHours().toString()
    expect(reportHoursFromSeconds('hours', seconds)).toBe(expected)
  })

  it('rejects seconds outside the safe integer range as a validation error', () => {
    expect(() => reportHoursFromSeconds('hours', '9007199254740992'))
      .toThrow(expect.objectContaining({ status: 422, code: 'ValidationFailed' }))
  })
})
