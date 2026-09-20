import { describe, expect, it } from 'vitest'
import { pageQuerySchema } from '../src/index.js'

describe('canonical pagination query', () => {
  it('coerces URL digits and applies the defaults', () => {
    expect(pageQuerySchema.parse({ page: '2', limit: '50' })).toEqual({ page: 2, limit: 50 })
    expect(pageQuerySchema.parse({})).toEqual({ page: 1, limit: 50 })
  })

  it('rejects zero, over-cap, non-integer and floating-point values', () => {
    for (const input of [
      { page: 0, limit: 50 },
      { page: 1, limit: 501 },
      { page: 1, limit: 'x' },
      { page: 1.5, limit: 50 },
    ]) {
      expect(pageQuerySchema.safeParse(input).success).toBe(false)
    }
  })
})
