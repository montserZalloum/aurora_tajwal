import { describe, expect, it } from 'vitest'
import { deriveClassificationCoverageStatus } from '../src/classification/coverage.js'

/**
 * Phase 4 §2.9 / PD-CLASSCOV — coverage status is one shared, pure wire rule.
 * This table pins the order of the specified branches so mixed stale/missing facts
 * cannot be reinterpreted by one API reader.
 */
describe('classification coverage status', () => {
  it.each([
    [{ records: 0, classified: 0, missing: 0, stale: 0 }, 'empty'],
    [{ records: 3, classified: 3, missing: 0, stale: 0 }, 'complete'],
    [{ records: 3, classified: 0, missing: 3, stale: 0 }, 'none'],
    [{ records: 3, classified: 2, missing: 1, stale: 0 }, 'partial'],
    [{ records: 3, classified: 3, missing: 0, stale: 1 }, 'stale'],
    [{ records: 4, classified: 3, missing: 1, stale: 1 }, 'partial'],
  ] as const)('derives %s as %s', (counts, expected) => {
    expect(deriveClassificationCoverageStatus(counts)).toBe(expected)
  })
})
