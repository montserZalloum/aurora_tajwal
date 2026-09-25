import type { PatternDayRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedHolidayFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * G-04 (docs/end-user-training/gaps.html): a holiday is binding on EVERY live pattern
 * (PD-66, spec §2.6) whatever the order of the two writes. `holiday-change-regenerates-
 * day-kind.spec.ts` holds the holiday-second order and the generator holds its own; this
 * file holds the third: the holiday exists FIRST and an authored pattern's days are
 * written SECOND, through R-3's `PUT /api/patterns/{id}/days`. Before the fix the day
 * stayed `work`, so one calendar gave a generated pattern 208 h in August 2026 and an
 * authored one 216 h.
 */

/** A Wednesday — a day the grid works, and the holiday converts it. */
const THE_HOLIDAY = '2026-08-26'
/** A Thursday on an ARCHIVED holiday — nothing converts it (INV-10). */
const ARCHIVED_HOLIDAY = '2026-08-27'
/** A Friday the grid rests, on a live holiday — nothing to convert (PD-66). */
const REST_FRIDAY = '2026-08-28'

/** One eight-hour day; the conversion keeps it (PD-66). */
const DAY_SECONDS = 28_800

describe('G-04 — a holiday converts an authored pattern whose days are written after it', () => {
  let app: TestApp
  let agent: Agent
  let patternId: string
  let shiftId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  // Per TEST: `test/setup.ts` truncates in a `beforeEach`, the session's `user_account` too.
  beforeEach(async () => {
    const org = await seedOrgFixture()
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    shiftId = shifts.officeId
    await seedHolidayFixture({ n: 1, dates: [THE_HOLIDAY] })
    const archived = await seedHolidayFixture({ n: 2, dates: [ARCHIVED_HOLIDAY] })
    await ownerPool().query(`UPDATE holiday SET archived_at = now() WHERE id = ANY($1::text[])`, [
      archived.holidayIds,
    ])
    await seedHolidayFixture({ n: 3, dates: [REST_FRIDAY] })
    const pattern = await seedPatternFixture({
      n: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: 'G04-AUTH',
      periodKind: 'date_range',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-31',
    })
    patternId = pattern.id
    agent = (await app.asStaff()).agent
  })

  afterAll(async () => {
    await app.close()
  })

  it('writes the holiday date as public_holiday, seconds kept; archived and rest dates untouched', async () => {
    const response = await agent.put(`/api/patterns/${patternId}/days`).send({
      days: [
        { date: THE_HOLIDAY, day_kind: 'work', seconds: DAY_SECONDS, shift_type_id: shiftId },
        { date: ARCHIVED_HOLIDAY, day_kind: 'work', seconds: DAY_SECONDS, shift_type_id: shiftId },
        { date: REST_FRIDAY, day_kind: 'rest', seconds: 0, shift_type_id: null },
      ],
    })
    expect(response.status, response.text).toBe(200)
    const rows = (response.body as { rows: PatternDayRow[] }).rows
    const byDate = new Map(rows.map((row) => [row.date, row]))

    expect(byDate.get(THE_HOLIDAY)).toMatchObject({ day_kind: 'public_holiday', seconds: DAY_SECONDS })
    expect(byDate.get(ARCHIVED_HOLIDAY)).toMatchObject({ day_kind: 'work', seconds: DAY_SECONDS })
    expect(byDate.get(REST_FRIDAY)).toMatchObject({ day_kind: 'rest', seconds: 0 })
  })
})
