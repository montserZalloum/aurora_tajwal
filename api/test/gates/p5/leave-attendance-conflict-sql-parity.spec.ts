import { beforeAll, describe, expect, it } from 'vitest'
import { leaveDayPayPercentage } from '../../../src/kernel/leave/tier-pct.js'
import {
  leaveAttendanceConflictDayPositiveSql,
  leaveAttendanceConflictEligibleSql,
} from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { seedLeaveTypesFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

type ParityCase = {
  label: string
  to: string
  tierApplied: Array<Record<string, unknown>>
  perDayPositive: boolean[]
}

describe('G-93 leave conflict SQL matches leave tier pricing', () => {
  let annualTypeId: string

  beforeAll(async () => {
    const types = await seedLeaveTypesFixture()
    annualTypeId = types.ANNUAL!
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL type')
  })

  it.each<ParityCase>([
    {
      label: 'uses an explicit string pct before pay_percentage', to: '2026-05-12',
      tierApplied: [{ pct: '0.00', pay_percentage: '100.00' }], perDayPositive: [false],
    },
    {
      label: 'falls through a numeric pct to the live tier', to: '2026-05-12',
      tierApplied: [{ pct: 0 }], perDayPositive: [true],
    },
    {
      label: 'falls through a null pct to the live tier', to: '2026-05-12',
      tierApplied: [{ pct: null }], perDayPositive: [true],
    },
    {
      label: 'uses string pay_percentage when pct is null', to: '2026-05-12',
      tierApplied: [{ pct: null, pay_percentage: '0.00' }], perDayPositive: [false],
    },
    {
      label: 'falls back on days beyond a short applied array', to: '2026-05-13',
      tierApplied: [{ pct: '0.00', pay_percentage: '0.00' }], perDayPositive: [false, true],
    },
    {
      label: 'uses the live tier for an empty legacy snapshot', to: '2026-05-12',
      tierApplied: [], perDayPositive: [true],
    },
  ])('matches per-day pricing when it $label', async ({ to, tierApplied, perDayPositive }) => {
    const from = '2026-05-12'
    const dayCount = perDayPositive.length
    const tsDayPositive: boolean[] = []
    for (let dayIndex = 1; dayIndex <= dayCount; dayIndex += 1) {
      const pct = await leaveDayPayPercentage(ownerPool(), {
        tierApplied,
        leaveTypeId: annualTypeId,
        typeKind: 'annual',
        policyParameters: {},
        dayIndex,
      })
      tsDayPositive.push(Number(pct) > 0)
    }
    expect(tsDayPositive).toEqual(perDayPositive)

    const sql = `SELECT ARRAY(
                    SELECT ${leaveAttendanceConflictDayPositiveSql('lr', 'covered.day_index')}
                      FROM generate_series(1, (lr.to_date - lr.from_date) + 1) AS covered(day_index)
                     ORDER BY covered.day_index
                  ) AS day_positive,
                  ${leaveAttendanceConflictEligibleSql('lr', 'lt')} AS eligible
       FROM (SELECT $1::text AS leave_type_id,
                    $2::date AS from_date,
                    $3::date AS to_date,
                    $4::jsonb AS tier_applied) lr
       CROSS JOIN (SELECT 'annual'::text AS kind) lt`
    const { rows } = await ownerPool().query<{ day_positive: boolean[]; eligible: boolean }>(sql, [
      annualTypeId, from, to, JSON.stringify(tierApplied),
    ])
    expect(rows[0]?.day_positive).toEqual(tsDayPositive)
    expect(rows[0]?.eligible).toBe(tsDayPositive.some(Boolean))
  })
})
