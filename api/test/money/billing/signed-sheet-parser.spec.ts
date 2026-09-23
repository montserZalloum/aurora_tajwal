import { describe, expect, it } from 'vitest'
import { createSignedSheetParser } from '../../../src/money/billing/index.js'

describe('signed-sheet parser · truncating partial-hour quantities', () => {
  it('truncates 6:57 to 6.9 h at a 0.1 h unit', () => {
    const parser = createSignedSheetParser()

    expect(
      parser.parseDuration('6:57', { time_parsing: 'hh:mm', partial_hour_unit: '0.1' }),
    ).toBe(24_840)
  })
})
