import type { DuplicateCandidate } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { seedPatternFixture, seedShiftTypesFixture, type DaySpec } from '../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * FR-ROS-9's finder walks every pattern whose `period_start`…`period_end` (inclusive)
 * OVERLAPS the queried month — the same rule `GET /api/patterns` lists by
 * (`pattern-list-month-overlap.spec.ts`) — and still pairs two patterns only when their
 * `pattern_day` rows match cell for cell.
 *
 * The defect this pins: the finder's pool was `period_start = '<month>-01'`, so a pair of
 * identical slices generated from 2026-09-23 was never compared under any month, and every
 * candidate reported the queried month's 1st as its `period_start`.
 */

const TWELVE_HOURS = 12 * 3600

/** 4 work / 4 rest from `from` to `to` inclusive, 12 h a work day; `phase` shifts the cycle. */
function fourOnFourOff(from: string, to: string, shiftTypeId: string, phase = 0): DaySpec[] {
  const days: DaySpec[] = []
  const end = new Date(`${to}T00:00:00Z`)
  for (let d = new Date(`${from}T00:00:00Z`), i = phase; d <= end; d.setUTCDate(d.getUTCDate() + 1), i += 1) {
    const work = i % 8 < 4
    days.push({
      date: d.toISOString().slice(0, 10),
      day_kind: work ? 'work' : 'rest',
      seconds: work ? TWELVE_HOURS : 0,
      shift_type_id: work ? shiftTypeId : null,
    })
  }
  return days
}

const pairKey = (duplicateId: string, originalId: string) => `${duplicateId}≡${originalId}`
const rowPair = (row: DuplicateCandidate) => pairKey(row.roster_pattern_id, row.duplicate_of_pattern_id)

describe('GET /api/patterns/duplicates · a pair is found in every month it overlaps', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let siteId!: string
  let ids!: Record<'spanA' | 'spanB' | 'phaseShifted' | 'septOnly' | 'augA' | 'augB' | 'novA' | 'novB', string>

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture({ n: 7500 })
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    siteId = org.siteId
    const scope = { siteId: org.siteId, departmentId: org.openDepartmentId }
    const seed = async (n: number, code: string, days: DaySpec[]) =>
      (await seedPatternFixture({ ...scope, n, code, days })).id
    const office = shifts.officeId

    ids = {
      // The pair: identical cell for cell, 2026-09-23 → 2026-10-23.
      spanA: await seed(7501, 'SPAN-A', fourOnFourOff('2026-09-23', '2026-10-23', office)),
      spanB: await seed(7502, 'SPAN-B', fourOnFourOff('2026-09-23', '2026-10-23', office)),
      // Same range, cycle two days later: overlaps, is not a duplicate.
      phaseShifted: await seed(7503, 'SPAN-C', fourOnFourOff('2026-09-23', '2026-10-23', office, 2)),
      // The pair's first eight days exactly, and nothing after: a subset is not a duplicate.
      septOnly: await seed(7504, 'SEPT', fourOnFourOff('2026-09-23', '2026-09-30', office)),
      // Identical pairs in months the spanning pair does not touch.
      augA: await seed(7505, 'AUG-A', fourOnFourOff('2026-08-01', '2026-08-31', office)),
      augB: await seed(7506, 'AUG-B', fourOnFourOff('2026-08-01', '2026-08-31', office)),
      novA: await seed(7507, 'NOV-A', fourOnFourOff('2026-11-01', '2026-11-30', office)),
      novB: await seed(7508, 'NOV-B', fourOnFourOff('2026-11-01', '2026-11-30', office)),
    }
    agent = (await app.asStaff()).agent
  })

  async function duplicates(period: string): Promise<DuplicateCandidate[]> {
    const response = await agent.get('/api/patterns/duplicates').query({ site: siteId, period })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body.rows as DuplicateCandidate[]
  }

  it('finds the mid-month pair under September and under October', async () => {
    for (const period of ['2026-09', '2026-10']) {
      const rows = await duplicates(period)
      expect(rows.map(rowPair), `${period}: the pair, and only the pair`).toEqual([pairKey(ids.spanB, ids.spanA)])
      const [row] = rows
      expect(row!.period_start, 'the pattern’s own start, not the queried month’s 1st').toBe('2026-09-23')
      expect(row!.day_count).toBe(31)
    }
  })

  it('pairs only cell-for-cell matches among the overlapping patterns', async () => {
    const ids9 = (await duplicates('2026-09')).flatMap((row) => [row.roster_pattern_id, row.duplicate_of_pattern_id])
    expect(ids9, 'same range, other phase').not.toContain(ids.phaseShifted)
    expect(ids9, 'a subset of the pair’s days').not.toContain(ids.septOnly)
  })

  it('keeps pairs outside the selected month excluded', async () => {
    const september = (await duplicates('2026-09')).map(rowPair)
    expect(september).not.toContain(pairKey(ids.augB, ids.augA))
    expect(september).not.toContain(pairKey(ids.novB, ids.novA))

    expect((await duplicates('2026-08')).map(rowPair), 'August: its own pair only').toEqual([
      pairKey(ids.augB, ids.augA),
    ])
    expect((await duplicates('2026-11')).map(rowPair), 'November: its own pair only').toEqual([
      pairKey(ids.novB, ids.novA),
    ])
    const august = await duplicates('2026-08')
    expect(august[0]!.period_start).toBe('2026-08-01')
  })
})
