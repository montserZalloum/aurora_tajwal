import { describe, expect, it } from 'vitest'
import type { ClassificationTraceStep } from '@tajwal/contracts'
import { classificationTraceToDisplaySteps } from '../../src/api/traces'

/**
 * P4-T12 replaced P4-FIX-02's throwing seam with the real mapping. P4-FIX-02's own
 * proof asserted the seam threw a not-implemented error; now that the mapping has
 * landed that assertion is retired and this file proves the seam's live contract
 * instead: it is callable, total (an empty trace yields an empty display list), and
 * it returns one or more typed display steps for a well-formed classification step.
 *
 * The per-kind mapping itself is `traces-classification.spec.ts`'s job; this stays
 * the focused seam check.
 */
describe('P4-T12 · classification trace adapter seam', () => {
  it('is callable and returns an empty display trace for an empty input', () => {
    expect(classificationTraceToDisplaySteps([])).toEqual([])
  })

  it('maps a well-formed step to a typed display step rather than throwing', () => {
    const steps: ClassificationTraceStep[] = [
      { kind: 'input', label: 'المدخل', from: 'attendance_record#ATR-1', value: '36000', unit: 's' },
    ]
    const display = classificationTraceToDisplaySteps(steps)
    expect(display).toHaveLength(1)
    expect(display[0]?.layer).toBe('مدخل')
    expect(display[0]?.label).toBe('المدخل')
  })
})
