import { beforeEach, describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedHolidayFixture, seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import {
  seedAttendanceRecordFixture,
  seedAttendanceRuleLayer,
  seedReviewQueueItemFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-004 (full-lifecycle QA run 01) — BR-5a splits at midnight ONLY when the crossing
 * touches a recognised public holiday (requirements §4.4, PRD §5.4.3).
 *
 * The run found every overnight work-day shift split as if the next day were a PH: 23
 * crossings, 135 h of phantom holiday hours in a July with no holiday. No spec drove the REAL
 * runner over a crossing — the grid and decision specs insert `day_classification` rows by
 * hand — so the orientation-only gate in `resolveMidnight` was never exercised.
 *
 * One contract, an 8 h work cover every day of May, and two holidays converted on the roster
 * (PD-66): `2026-05-25` alone and the `2026-05-29..30` block. Four crossings, each 16:00/20:00
 * → 06:00, run through BOTH runner paths (the batched `run` and the single-record
 * `reclassify`, which read the landing day differently):
 *
 *   work → PH      (05-24) forward split: 8 basic · 0 OT · 6 holiday (overtime_first)
 *   work → work    (05-26) the E2E-004 case: NO split, 8 basic · 2 OT · 0 holiday
 *   PH → PH        (05-29) inside a holiday block: NO split, 14 holiday
 *   PH → work      (05-30) reverse split (PD-349): 6 basic · 0 OT · 8 holiday
 *
 * Goldens are hand-computed from PRD §5.4.3's arithmetic, not read from the SUT.
 */

const HOUR = 3600
const PERIOD = '2026-05'

const CTX: WriteContext = {
  actorId: 'e2e-004',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'e2e-004-midnight',
}

type Expected = { basic: number; overtime: number; holiday: number; split: boolean }

const CASES: ReadonlyArray<{
  name: string
  entry: string
  inAt: string
  outAt: string
  acceptOutOfRoster?: boolean
  expected: Expected
}> = [
  {
    name: 'work → PH splits forward',
    entry: '2026-05-24',
    inAt: '2026-05-24T16:00:00+03:00',
    outAt: '2026-05-25T06:00:00+03:00',
    expected: { basic: 8 * HOUR, overtime: 0, holiday: 6 * HOUR, split: true },
  },
  {
    name: 'work → work does not split (E2E-004)',
    entry: '2026-05-26',
    inAt: '2026-05-26T20:00:00+03:00',
    outAt: '2026-05-27T06:00:00+03:00',
    expected: { basic: 8 * HOUR, overtime: 2 * HOUR, holiday: 0, split: false },
  },
  {
    name: 'PH → PH inside a block does not split',
    entry: '2026-05-29',
    inAt: '2026-05-29T16:00:00+03:00',
    outAt: '2026-05-30T06:00:00+03:00',
    acceptOutOfRoster: true,
    expected: { basic: 0, overtime: 0, holiday: 14 * HOUR, split: false },
  },
  {
    name: 'PH → work splits reverse (PD-349)',
    entry: '2026-05-30',
    inAt: '2026-05-30T16:00:00+03:00',
    outAt: '2026-05-31T06:00:00+03:00',
    acceptOutOfRoster: true,
    expected: { basic: 6 * HOUR, overtime: 0, holiday: 8 * HOUR, split: true },
  },
]

type World = { personId: string; recordIds: Map<string, string> }

async function seedWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const person = await seedPersonFixture({ n: 1 })
  const contract = await seedContractFixture({
    n: 1,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8 })
  await seedHolidayFixture({ n: 1, dates: ['2026-05-25'] })
  await seedHolidayFixture({ n: 2, dates: ['2026-05-29', '2026-05-30'] })
  // The conversion `HolidayService` performs (PD-66): the roster's `public_holiday` cover is
  // phase 4's recognition evidence.
  await ownerPool().query(
    `UPDATE pattern_day pd
        SET day_kind = 'public_holiday'
       FROM roster_pattern rp
      WHERE pd.roster_pattern_id = rp.id
        AND rp.legal_entity_id = $1
        AND pd.date = ANY($2::date[])
        AND pd.day_kind = 'work'`,
    [org.legalEntityId, ['2026-05-25', '2026-05-29', '2026-05-30']],
  )

  const recordIds = new Map<string, string>()
  for (const c of CASES) {
    const actual = (Date.parse(c.outAt) - Date.parse(c.inAt)) / 1000
    const record = await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: c.entry,
      deviceSeconds: actual,
      payableSeconds: actual,
      sourceFlag: 'يدوي',
      segments: [{ inAt: c.inAt, outAt: c.outAt, origin: 'supervisor_typed' }],
      ...(c.acceptOutOfRoster ? { acceptOutOfRoster: true } : {}),
    })
    recordIds.set(c.entry, record.id)
  }

  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  return { personId: person.id, recordIds }
}

async function classificationOf(recordId: string): Promise<Expected> {
  const { rows } = await ownerPool().query<{
    basic_seconds: number
    overtime_seconds: number
    holiday_seconds: number
    midnight_split_applied: boolean
  }>(
    `SELECT basic_seconds, overtime_seconds, holiday_seconds, midnight_split_applied
       FROM day_classification WHERE attendance_record_id = $1`,
    [recordId],
  )
  expect(rows, `one day_classification row for ${recordId}`).toHaveLength(1)
  const row = rows[0]!
  return {
    basic: row.basic_seconds,
    overtime: row.overtime_seconds,
    holiday: row.holiday_seconds,
    split: row.midnight_split_applied,
  }
}

async function openMidnightChoices(): Promise<number> {
  const { rows } = await ownerPool().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM review_queue_item WHERE kind = 'midnight_ph_choice'`,
  )
  return rows[0]?.n ?? 0
}

describe('E2E-004 · BR-5a splits only a crossing that touches a recognised PH', () => {
  let world: World
  beforeEach(async () => {
    world = await seedWorld()
  })

  it('the batched run classifies each crossing by the day it lands on', async () => {
    await createClassificationRunner().run({ scope: 'person', ref: world.personId, period: PERIOD }, CTX)

    for (const c of CASES) {
      expect(await classificationOf(world.recordIds.get(c.entry)!), c.name).toEqual(c.expected)
    }
    // A choice item only for the two crossings that really touch a PH.
    expect(await openMidnightChoices()).toBe(2)
  })

  it('the single-record reclassify path agrees', async () => {
    const runner = createClassificationRunner()
    for (const c of CASES) {
      await runner.reclassify(world.recordIds.get(c.entry)!, CTX)
      expect(await classificationOf(world.recordIds.get(c.entry)!), c.name).toEqual(c.expected)
    }
  })
})

/**
 * E2E-012 — the item the old split opened on the work → work crossing (05-26) outlived the
 * fix: re-classification stopped splitting, but nothing closed the choice, so T-7 asked for
 * 23 decisions about distributions that no longer existed. Each path below starts from that
 * orphan and must close it with a reason, and must leave the two real PH crossings' choices
 * open. The unchanged-hash path is the QA database's own state: the day was already
 * re-classified by the P-2 audit run before the fix landed.
 */
describe('E2E-012 · a crossing that no longer splits closes its orphaned midnight choice', () => {
  const ORPHAN_ENTRY = '2026-05-26'
  let world: World
  beforeEach(async () => {
    world = await seedWorld()
  })

  async function plantOrphan(): Promise<string> {
    const item = await seedReviewQueueItemFixture({
      kind: 'midnight_ph_choice',
      subjectRef: { attendance_record_id: world.recordIds.get(ORPHAN_ENTRY)! },
      severity: 'critical',
    })
    return item.id
  }

  async function itemState(id: string) {
    const { rows } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      resolution_note: string | null
      resolved_by: string | null
    }>(
      `SELECT status, resolution_kind, resolution_note, resolved_by
         FROM review_queue_item WHERE id = $1`,
      [id],
    )
    return rows[0]
  }

  async function unresolvedMidnightChoices(): Promise<number> {
    const { rows } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM review_queue_item
        WHERE kind = 'midnight_ph_choice' AND status <> 'resolved'`,
    )
    return rows[0]?.n ?? 0
  }

  const RESOLVED = {
    status: 'resolved',
    resolution_kind: 'acknowledged',
    resolution_note: expect.stringContaining('منتصف الليل'),
    resolved_by: CTX.actorId,
  }

  it('the batched run closes it when the day is (re)written', async () => {
    const orphan = await plantOrphan()
    const { run_id } = await createClassificationRunner().run(
      { scope: 'person', ref: world.personId, period: PERIOD },
      CTX,
    )

    expect(await itemState(orphan)).toEqual(RESOLVED)
    // The two crossings that really touch a PH keep their open choice.
    expect(await unresolvedMidnightChoices()).toBe(2)
    const { rows } = await ownerPool().query<{ queue_items_closed: number }>(
      `SELECT queue_items_closed FROM classification_run WHERE id = $1`,
      [run_id],
    )
    expect(rows[0]?.queue_items_closed).toBe(1)
  })

  it('the batched run closes it on an unchanged input hash too', async () => {
    const runner = createClassificationRunner()
    await runner.run({ scope: 'person', ref: world.personId, period: PERIOD }, CTX)
    const orphan = await plantOrphan()
    await runner.run({ scope: 'person', ref: world.personId, period: PERIOD }, CTX)

    expect(await itemState(orphan)).toEqual(RESOLVED)
    expect(await unresolvedMidnightChoices()).toBe(2)
  })

  it('the single-record reclassify path closes it', async () => {
    const orphan = await plantOrphan()
    await createClassificationRunner().reclassify(world.recordIds.get(ORPHAN_ENTRY)!, CTX)

    expect(await itemState(orphan)).toEqual(RESOLVED)
  })
})
