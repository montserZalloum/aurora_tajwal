import type { PatternRow } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import { seedPatternFixture, seedShiftTypesFixture, type DaySpec } from '../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * R-3's month filter lists a pattern in every month its `period_start`…`period_end`
 * (inclusive) OVERLAPS — not only in the month whose 1st it starts on.
 *
 * The defect this pins: «دورة النور — 4 عمل / 4 راحة» generated a monthly slice from
 * 2026-09-23 to 2026-10-23, and `GET /api/patterns` matched `period_start = '<month>-01'`
 * exactly, so the slice was invisible under every month R-3 could pick.
 */

const TWELVE_HOURS = 12 * 3600

/** 4 work / 4 rest from `from` to `to` inclusive, 12 h a work day. */
function fourOnFourOff(from: string, to: string, shiftTypeId: string): DaySpec[] {
  const days: DaySpec[] = []
  const end = new Date(`${to}T00:00:00Z`)
  for (let d = new Date(`${from}T00:00:00Z`), i = 0; d <= end; d.setUTCDate(d.getUTCDate() + 1), i += 1) {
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

describe('GET /api/patterns · a pattern is listed in every month it overlaps', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let ids!: { spanning: string; august: string; november: string; endsOnFirst: string }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture({ n: 7400 })
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const scope = { siteId: org.siteId, departmentId: org.openDepartmentId }

    const spanning = await seedPatternFixture({
      ...scope, n: 7401, code: 'NUR-OPS-A',
      days: fourOnFourOff('2026-09-23', '2026-10-23', shifts.officeId),
    })
    const august = await seedPatternFixture({
      ...scope, n: 7402, code: 'AUG',
      days: fourOnFourOff('2026-08-01', '2026-08-31', shifts.officeId),
    })
    const november = await seedPatternFixture({
      ...scope, n: 7403, code: 'NOV',
      days: fourOnFourOff('2026-11-01', '2026-11-30', shifts.officeId),
    })
    // `period_end` is inclusive: a pattern whose last day is 1 September is September's too.
    const endsOnFirst = await seedPatternFixture({
      ...scope, n: 7404, code: 'EDGE',
      days: fourOnFourOff('2026-08-10', '2026-09-01', shifts.officeId),
    })
    ids = { spanning: spanning.id, august: august.id, november: november.id, endsOnFirst: endsOnFirst.id }
    agent = (await app.asStaff()).agent
  })

  async function listed(period: string, periodTo?: string): Promise<{ rows: PatternRow[]; total: number }> {
    const response = await agent.get('/api/patterns').query(periodTo ? { period, period_to: periodTo } : { period })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return { rows: response.body.rows as PatternRow[], total: response.body.total_row_count as number }
  }

  it('lists the 2026-09-23 → 2026-10-23 slice under September AND October', async () => {
    const september = await listed('2026-09')
    const october = await listed('2026-10')

    for (const [label, month] of [['2026-09', september], ['2026-10', october]] as const) {
      const row = month.rows.find((r) => r.id === ids.spanning)
      expect(row, `the spanning slice is listed under ${label}`).toBeDefined()
      expect(row!.period_start, 'its own period, not the queried month').toBe('2026-09-23')
      expect(row!.period_end).toBe('2026-10-23')
    }
  })

  it('reports each month’s own share of the spanning slice', async () => {
    const inSeptember = (await listed('2026-09')).rows.find((r) => r.id === ids.spanning)!
    const inOctober = (await listed('2026-10')).rows.find((r) => r.id === ids.spanning)!

    // 23–30 Sep: days 0–7 of the cycle → 4 work, 4 rest.
    expect(inSeptember.work_days).toBe(4)
    expect(inSeptember.rest_days).toBe(4)
    expect(inSeptember.period_seconds).toBe(4 * TWELVE_HOURS)
    // 1–23 Oct: days 8–30 → 12 work, 11 rest.
    expect(inOctober.work_days).toBe(12)
    expect(inOctober.rest_days).toBe(11)
    expect(inOctober.period_seconds).toBe(12 * TWELVE_HOURS)
  })

  it('keeps patterns that do not touch the month hidden', async () => {
    const september = await listed('2026-09')
    expect(september.rows.map((r) => r.id).toSorted()).toEqual([ids.spanning, ids.endsOnFirst].toSorted())
    expect(september.total, 'the count agrees with the page').toBe(2)

    const october = await listed('2026-10')
    expect(october.rows.map((r) => r.id)).toEqual([ids.spanning])
    expect(october.total).toBe(1)

    const august = await listed('2026-08')
    expect(august.rows.map((r) => r.id).toSorted()).toEqual([ids.august, ids.endsOnFirst].toSorted())
    expect(august.rows.map((r) => r.id), 'a slice starting 23 Sep is not August’s').not.toContain(ids.spanning)

    const november = await listed('2026-11')
    expect(november.rows.map((r) => r.id), 'a slice ending 23 Oct is not November’s').toEqual([ids.november])
  })

  // G-09: R-5 files an open-ended segment from a contract's start — years before the pattern
  // it will run on — so it asks for every pattern covering ANY part of the segment.
  it('widens the window to a range of months with period_to, inclusive', async () => {
    const window = await listed('2026-08', '2026-09')
    expect(window.rows.map((r) => r.id).toSorted()).toEqual([ids.august, ids.endsOnFirst, ids.spanning].toSorted())
    expect(window.total).toBe(3)
    // The totals are the WINDOW's: August and September's share of the spanning slice.
    expect(window.rows.find((r) => r.id === ids.spanning)!.work_days).toBe(4)
  })

  it('lists every pattern from period on with period_to=open', async () => {
    const fromLastYear = await listed('2025-01', 'open')
    expect(fromLastYear.rows.map((r) => r.id).toSorted())
      .toEqual([ids.august, ids.endsOnFirst, ids.spanning, ids.november].toSorted())
    const fromOctober = await listed('2026-10', 'open')
    expect(fromOctober.rows.map((r) => r.id).toSorted()).toEqual([ids.spanning, ids.november].toSorted())
  })

  it('refuses a period_to before period', async () => {
    const response = await agent.get('/api/patterns').query({ period: '2026-10', period_to: '2026-09' })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ValidationFailed')
  })
})
