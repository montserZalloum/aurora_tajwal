import { describe, expect, it } from 'vitest'
import { parseIntegerInput } from '../../src/lib/integer-input'

describe('parseIntegerInput', () => {
  it.each(['', ' 12', '12abc', '-3', 'abc', '1.9'])('matches parseInt(%j, 10)', (text) => {
    expect(parseIntegerInput(text)).toBe(Number.parseInt(text, 10))
  })
})
