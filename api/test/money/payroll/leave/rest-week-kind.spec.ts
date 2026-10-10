import { describe, expect, it } from 'vitest'
import { countsTowardRestWeekForKind } from '../../../../src/money/payroll/leave/requests.service.js'

describe('FR-FRI-12 · rest-week leave policy is keyed by semantic kind', () => {
  it('keeps the four shipped kind decisions identical to their stored rule defaults', () => {
    const parameters = {
      counts_toward_rest_week_by_type: {
        annual: true,
        sick: false,
        bereavement: true,
        unpaid: false,
      },
    }
    const results = (['annual', 'sick', 'bereavement', 'unpaid'] as const).map((kind) =>
      countsTowardRestWeekForKind(kind, parameters, !parameters.counts_toward_rest_week_by_type[kind]),
    )
    expect(results).toEqual([true, false, true, false])
  })

  it('uses the type column for other even if the legacy JSON has an other key', () => {
    const parameters = { counts_toward_rest_week_by_type: { other: true } }
    expect(countsTowardRestWeekForKind('other', parameters, false)).toBe(false)
    expect(countsTowardRestWeekForKind('other', parameters, true)).toBe(true)
  })
})
