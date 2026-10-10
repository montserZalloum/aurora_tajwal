import { describe, expect, it } from 'vitest'
import type pg from 'pg'
import { leaveDayIsPaid, leaveDayPayPercentage } from '../../../src/kernel/leave/tier-pct.js'

const typeTierFallback = {
  async query() {
    return { rows: [{ pay_percentage: '100.00' }] }
  },
} as unknown as Pick<pg.Pool, 'query'>

describe('leave tier policy is selected by semantic leave kind', () => {
  it('uses the statutory sick percentage for a sick kind even when its former code was MRD', async () => {
    const percentage = await leaveDayPayPercentage(typeTierFallback, {
      tierApplied: null,
      leaveTypeId: 'leave-type-mrd',
      typeKind: 'sick',
      policyParameters: {
        sick_tiers: [{ from_day: 15, to_day: 28, pay_percentage: '50.00' }],
      },
      dayIndex: 20,
    })
    expect(percentage).toBe('50.00')
  })

  it('uses the sick kind when deciding whether the statutory day counts as paid for SS', async () => {
    const paid = await leaveDayIsPaid(typeTierFallback, {
      tierApplied: null,
      leaveTypeId: 'leave-type-mrd',
      typeKind: 'sick',
      policyParameters: {
        sick_tiers: [{ from_day: 15, to_day: 28, pay_percentage: '0.00' }],
      },
      dayIndex: 20,
    })
    expect(paid).toBe(false)
  })
})
