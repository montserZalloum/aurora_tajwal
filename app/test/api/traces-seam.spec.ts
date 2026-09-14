import { describe, expect, it } from 'vitest'
import { classificationTraceToDisplaySteps } from '../../src/api/traces'

/**
 * P4-FIX-02's focused proof that the classification trace adapter P4-T03 reaches is a
 * callable, type-safe seam that throws a P4-T12 not-implemented error. Deliberately
 * not the P4-T03/T12 `traces-classification.spec.ts`; this asserts the seam contract
 * only.
 */
describe('P4-FIX-02 · classification trace adapter seam', () => {
  it('throws a P4-T12 not-implemented error', () => {
    expect(() => classificationTraceToDisplaySteps([])).toThrow(
      'classificationTraceToDisplaySteps is not implemented yet — P4-T12 owes it',
    )
  })
})
