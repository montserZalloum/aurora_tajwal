import type { DuplicateCandidate, PatternRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
  type PatternFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { expectPagedList } from '../../support/paging.js'

/**
 * Phase-2 exit gate, `gate.md` §2 row `gates/p2/dedup-finder.spec.ts`:
 *
 *   "two patterns identical cell for cell in the same scope + period are listed; marking
 *    one as duplicate sets `dedup_of_pattern_id` and changes no assignment"
 *
 * ## The corpus failure
 *
 * `FR-ROS-9`, and `analysis/verification-analysis.md` §11 is where it was found: in the
 * Maintenance May 2026 workbook **`M` ≡ `MHD4` and `MHD1` ≡ `MHD12` are identical cell for
 * cell** — nineteen real grids under twenty-one codes. One employee's code even differs
 * between the statement and the roster (`MHD1` on one sheet, `MHD12` on the other) with no
 * impact on his pay, *because the two grids are the same grid*. Nobody could see that from
 * the file; the finder is how anybody sees it.
 *
 * ## THE FINDER PROPOSES, IT NEVER MERGES
 *
 * Spec §2.7 and the column comment on `roster_pattern.dedup_of_pattern_id` say the same
 * thing twice: *nothing is merged automatically and no assignment is rewritten.* The mark
 * is a note one person leaves for the next. A merge is a decision about who works what,
 * and it is not this endpoint's to take — so the whole of `describe` 3 below is an
 * assertion that a `POST` moved exactly one nullable column and nothing else in the
 * database.
 *
 * ## Why the negative controls are the point
 *
 * A finder that matched on the month's total would list `MHD7` beside `MHD13` — both are
 * 176 h in the corpus (`verification-analysis.md` §11: «MHD7/13/15 = 176+24+48») — and
 * those two are NOT the same roster: they agree on how many hours the month demands and
 * disagree about which days a man stands on site. Two patterns that agree on a total and
 * disagree on the days are two rosters, and one of the two men would be told to come in on
 * his rest day. So this file feeds the finder four near-misses in the SAME scope and
 * period as the twins:
 *
 *   `MHD4X` — `MHD4`'s grid with ONE cell four hours out (the transcription slip; the
 *             Maint file's own two 24-hour cells, where `Sheet1` records 8 for the same
 *             days, are this class of defect caught by hand)
 *   `MHD7`  — `M`'s grid with 2026-05-01 turned from rest to work: one cell
 *   `MHD13` — `M`'s grid with 2026-05-22 turned from rest to work: one cell
 *   `MHD7` ≟ `MHD13` — equal totals, two days apart
 *
 * plus an identical pair in JUNE and an identical pair at a SECOND SITE, which the finder
 * must leave alone because BR-14 makes identity `(code, scope, period)`. Both of those are
 * asked for a second time under their own period and site, so that «not listed» is shown
 * to be the scope filter and not blindness.
 *
 * One deviation from the task row, recorded rather than hidden: the row asks for a
 * near-miss «one date at 8 h instead of 12 h». The Maint grid is EIGHT hours a day
 * (`analysis/excel-05-analysis.md` §1: `M` = 21 × 8 = 168 h, rest Fridays 1, 8, 15, 22,
 * PH 25–30), so `MHD4X` carries the twelve and the twins carry the eight. Same one cell,
 * same four hours, read from the other side.
 *
 * Red until **P2-T05**: `GET /api/patterns/duplicates` and
 * `POST /api/patterns/{id}/mark-duplicate-of/{other}` do not exist — no rostering
 * controller is registered — and `PatternService.duplicates` / `.markDuplicateOf` have no
 * implementation. The first `describe` is corpus arithmetic and passes today; that is
 * deliberate, and it is the premise every HTTP assertion below rests on.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every one of these comes from `analysis/excel-05-analysis.md` §1 (the per-site pattern
// table) or `analysis/verification-analysis.md` §11 (the Maint file). None is an
// implementation's, and the first `describe` re-derives each from the day shapes before a
// single endpoint is called.

const HOUR_SECONDS = 3600

/** May 2026 has 31 dated columns, and the finder compares all 31 or it compares nothing. */
const DAYS_IN_MAY = 31

/**
 * Maint's `M`: «rest Fridays 1, 8, 15, 22; PH 25–30» (excel-05 §1, the Cementra/Maint `M`
 * row). Friday 29 May is NOT among them — it is inside the block and the workbook marks it
 * `PH`, which is why the grid has four rest days and six holidays rather than five and five.
 */
const M_REST_DATES = ['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22'] as const

/**
 * `MHD1`'s four. The corpus fixes its TOTALS — 168 + 32 + 48 = 248, the same bucket as `M`
 * and `MHD4` (`verification-analysis.md` §11) — and «rest days staggered per group», but it
 * does not publish which four dates. These are the Saturday half of the file's own
 * documented staggering unit: `MHD19` rests Fri + Sat, 1,2 / 8,9 / 15,16 / 22,23, and `M`
 * holds the Friday half. Nothing below depends on which four they are — only that they are
 * not `M`'s.
 */
const MHD1_REST_DATES = ['2026-05-02', '2026-05-09', '2026-05-16', '2026-05-23'] as const

/** `MHD7`: three rest days, so 22 work days — «MHD7/13/15 = 176+24+48». `M`'s set less the 1st. */
const MHD7_REST_DATES = ['2026-05-08', '2026-05-15', '2026-05-22'] as const

/** `MHD13`: the same three-rest bucket, staggered — `M`'s set less the 22nd. */
const MHD13_REST_DATES = ['2026-05-01', '2026-05-08', '2026-05-15'] as const

/** 21 work days × 8 h. `M` = 168 h at Cementra and Maint in May 2026 (BR-14, migration 0200). */
const M_REQUIRED_SECONDS = 168 * HOUR_SECONDS

/** 27 demanded days × 8 h: the 21 worked plus the six the Eid block took. */
const M_ROSTER_SECONDS = 216 * HOUR_SECONDS

/** 22 work days × 8 h. The number `MHD7` and `MHD13` SHARE and the totals trap is built on. */
const MHD7_REQUIRED_SECONDS = 176 * HOUR_SECONDS

const M_WORK_DAYS = 21
const M_REST_DAYS = 4
const M_PH_DAYS = 6

/** The Maint day: eight hours (excel-05 §1). */
const MAINT_DAY_SECONDS = 8 * HOUR_SECONDS

/** The one cell `MHD4X` gets wrong, and the value it gets wrong by four hours. */
const NEAR_MISS_DATE = '2026-05-04'
const NEAR_MISS_SECONDS = 12 * HOUR_SECONDS

/** A month with no corpus standing: it exists only to be OUT of the queried period. */
const JUNE = '2026-06'

const MAY_PERIOD_START = '2026-05-01'
const JUNE_PERIOD_START = '2026-06-01'

/**
 * The seven patterns that share (site, department, May 2026) — the pool the finder walks.
 * `C(7,2)` = 21 unordered candidate pairs, of which exactly two are identical.
 */
const PATTERNS_IN_SCOPE = 7
const CANDIDATE_PAIRS = 21
const IDENTICAL_PAIRS = 2

/**
 * Assignments per pattern. Four different numbers on purpose: `assignment_count` must be
 * the count for the row's OWN `roster_pattern_id` and not the other side's (3 vs 2, 4 vs 1),
 * not the pair's sum (5 and 5), not zero and not the scope's total (10).
 */
const ASSIGNMENTS_ON_M = 2
const ASSIGNMENTS_ON_MHD4 = 3
const ASSIGNMENTS_ON_MHD1 = 1
const ASSIGNMENTS_ON_MHD12 = 4
const ASSIGNMENTS_IN_SCOPE = 10

// -------------------------------------------------------------------- day shapes

/** Maint's May grid: eight hours a day, the named rest dates, the corpus's six-day PH block. */
function maintMay(restDates: readonly string[], shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(MAY, {
    hours: 8,
    restDates,
    publicHolidays: MAY_PH_BLOCK,
    shiftTypeId,
  })
}

/**
 * One cell changed and the rest copied. Throws when the date is not in the month, so a
 * near-miss can never silently become a twin.
 */
function withCellAt(days: readonly DaySpec[], date: string, seconds: number): DaySpec[] {
  let changed = 0
  const next = days.map((day) => {
    if (day.date !== date) return { ...day }
    changed += 1
    return { ...day, seconds }
  })
  if (changed !== 1) throw new Error(`${date} is not one cell of this month (matched ${changed})`)
  return next
}

/** The dates on which two shapes disagree about kind or seconds — the cell-for-cell test itself. */
function differingDates(left: readonly DaySpec[], right: readonly DaySpec[]): string[] {
  const byDate = new Map(right.map((day) => [day.date, day]))
  const differing = left
    .filter((day) => {
      const other = byDate.get(day.date)
      return other === undefined || other.day_kind !== day.day_kind || other.seconds !== day.seconds
    })
    .map((day) => day.date)
  const extra = right.filter((day) => !left.some((own) => own.date === day.date)).map((d) => d.date)
  return [...differing, ...extra].toSorted()
}

// ----------------------------------------------------------------------- the world

type World = {
  siteId: string
  departmentId: string
  otherSiteId: string
  /** The twins and the near-misses, all in (site, department, May 2026). */
  m: PatternFixture
  mhd4: PatternFixture
  mhd1: PatternFixture
  mhd12: PatternFixture
  mhd4x: PatternFixture
  mhd7: PatternFixture
  mhd13: PatternFixture
  /** An identical pair in June at the same site — BR-14's period half. */
  juneM: PatternFixture
  juneMhd4: PatternFixture
  /** An identical pair in May at another site — BR-14's scope half. */
  otherM: PatternFixture
  otherMhd4: PatternFixture
  /** How many `pattern_assignment` rows point at each pattern. */
  assignmentsOn: Map<string, number>
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const other = await seedOrgFixture({ n: 2 })
  // site_id NULL: a catalogue shift type usable by every site, so both sites' patterns
  // carry the SAME shift type and a cell can only differ by its kind or its seconds.
  const shifts = await seedShiftTypesFixture()
  const catalogue = await seedLookupsFixture({ commercialContractId: org.commercialContractId })

  const mDays = maintMay(M_REST_DATES, shifts.officeId)
  const mhd1Days = maintMay(MHD1_REST_DATES, shifts.officeId)
  const juneDays = weekdayMonth(JUNE, {
    hours: 8,
    restWeekdays: [5],
    shiftTypeId: shifts.officeId,
  })

  const atMaint = { siteId: org.siteId, departmentId: org.openDepartmentId }

  const m = await seedPatternFixture({ n: 1, code: 'M', nameAr: 'صيانة — M', ...atMaint, days: mDays })
  const mhd4 = await seedPatternFixture({
    n: 2,
    code: 'MHD4',
    nameAr: 'صيانة — MHD4',
    ...atMaint,
    days: mDays,
  })
  const mhd1 = await seedPatternFixture({
    n: 3,
    code: 'MHD1',
    nameAr: 'صيانة — MHD1',
    ...atMaint,
    days: mhd1Days,
  })
  const mhd12 = await seedPatternFixture({
    n: 4,
    code: 'MHD12',
    nameAr: 'صيانة — MHD12',
    ...atMaint,
    days: mhd1Days,
  })
  const mhd4x = await seedPatternFixture({
    n: 5,
    code: 'MHD4X',
    nameAr: 'صيانة — MHD4 بخلية واحدة مختلفة',
    ...atMaint,
    days: withCellAt(mDays, NEAR_MISS_DATE, NEAR_MISS_SECONDS),
  })
  const mhd7 = await seedPatternFixture({
    n: 6,
    code: 'MHD7',
    nameAr: 'صيانة — MHD7',
    ...atMaint,
    days: maintMay(MHD7_REST_DATES, shifts.officeId),
  })
  const mhd13 = await seedPatternFixture({
    n: 7,
    code: 'MHD13',
    nameAr: 'صيانة — MHD13',
    ...atMaint,
    days: maintMay(MHD13_REST_DATES, shifts.officeId),
  })

  const juneM = await seedPatternFixture({
    n: 8,
    code: 'M',
    nameAr: 'صيانة — M (حزيران)',
    ...atMaint,
    days: juneDays,
  })
  const juneMhd4 = await seedPatternFixture({
    n: 9,
    code: 'MHD4',
    nameAr: 'صيانة — MHD4 (حزيران)',
    ...atMaint,
    days: juneDays,
  })

  const atOtherSite = { siteId: other.siteId, departmentId: other.openDepartmentId }
  const otherM = await seedPatternFixture({
    n: 10,
    code: 'M',
    nameAr: 'موقع آخر — M',
    ...atOtherSite,
    days: mDays,
  })
  const otherMhd4 = await seedPatternFixture({
    n: 11,
    code: 'MHD4',
    nameAr: 'موقع آخر — MHD4',
    ...atOtherSite,
    days: mDays,
  })

  // Ten contracts, ten segments, four different counts. Every segment is open-ended and
  // starts on the 1st: the point of the count is «what a merge would touch», and every one
  // of these ten would have to be rewritten by hand if anybody merged the pair it sits on.
  const plan: ReadonlyArray<{ pattern: PatternFixture; count: number }> = [
    { pattern: m, count: ASSIGNMENTS_ON_M },
    { pattern: mhd4, count: ASSIGNMENTS_ON_MHD4 },
    { pattern: mhd1, count: ASSIGNMENTS_ON_MHD1 },
    { pattern: mhd12, count: ASSIGNMENTS_ON_MHD12 },
  ]
  const assignmentsOn = new Map<string, number>()
  let n = 0
  for (const { pattern, count } of plan) {
    assignmentsOn.set(pattern.id, count)
    for (let seat = 0; seat < count; seat += 1) {
      n += 1
      const contract = await seedContractFixture({
        n,
        siteId: org.siteId,
        departmentId: org.openDepartmentId,
        jobTitleId: catalogue.jobTitleIds[0],
      })
      await seedAssignmentFixture({
        n,
        employmentContractId: contract.id,
        rosterPatternId: pattern.id,
        validFrom: MAY_PERIOD_START,
      })
    }
  }

  return {
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    otherSiteId: other.siteId,
    m,
    mhd4,
    mhd1,
    mhd12,
    mhd4x,
    mhd7,
    mhd13,
    juneM,
    juneMhd4,
    otherM,
    otherMhd4,
    assignmentsOn,
  }
}

// ------------------------------------------------------------------- reading back

type StoredDay = { date: string; day_kind: string; seconds: number }

async function storedDays(patternId: string): Promise<StoredDay[]> {
  const { rows } = await ownerPool().query<StoredDay>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [patternId],
  )
  return rows
}

/** المطلوب as the STORED days hold it: public holidays out, rest out (spec §2.4). */
function demandedSeconds(days: readonly StoredDay[]): number {
  return days.reduce((sum, day) => (day.day_kind === 'work' ? sum + day.seconds : sum), 0)
}

/** Every segment in the database, by id — the map «nothing moved» is asserted against. */
async function assignmentsById(): Promise<Record<string, string>> {
  const { rows } = await ownerPool().query<{ id: string; roster_pattern_id: string }>(
    'SELECT id, roster_pattern_id FROM pattern_assignment ORDER BY id',
  )
  return Object.fromEntries(rows.map((row) => [row.id, row.roster_pattern_id]))
}

async function countRows(sql: string, parameters: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...parameters])
  return Number(rows[0]?.count ?? '0')
}

async function dedupOf(patternId: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ dedup_of_pattern_id: string | null }>(
    'SELECT dedup_of_pattern_id FROM roster_pattern WHERE id = $1',
    [patternId],
  )
  const row = rows.at(0)
  if (!row) throw new Error(`no roster_pattern ${patternId}`)
  return row.dedup_of_pattern_id
}

/** The pair as a set, because the finder chooses which side it calls the duplicate. */
function pairKey(a: string, b: string): string {
  return [a, b].toSorted().join(' ≡ ')
}

function rowPair(row: DuplicateCandidate): string {
  return pairKey(row.roster_pattern_id, row.duplicate_of_pattern_id)
}

async function duplicates(
  agent: Agent,
  query: { site: string; period: string },
): Promise<{ rows: DuplicateCandidate[]; total_row_count: number }> {
  const response = await agent.get('/api/patterns/duplicates').query(query)
  expect(response.status, response.text).toBe(200)
  return response.body as { rows: DuplicateCandidate[]; total_row_count: number }
}

// ------------------------------------------------------------------------- premise

describe('phase-2 gate · the Maint May 2026 grids the finder is asked about', () => {
  const mDays = maintMay(M_REST_DATES, null)
  const mhd1Days = maintMay(MHD1_REST_DATES, null)
  const mhd7Days = maintMay(MHD7_REST_DATES, null)
  const mhd13Days = maintMay(MHD13_REST_DATES, null)
  const mhd4xDays = withCellAt(mDays, NEAR_MISS_DATE, NEAR_MISS_SECONDS)

  it('is the corpus month: 21 work days, 4 rest, 6 PH, 168 h المطلوب', () => {
    expect(mDays, 'May 2026 has 31 dated columns and the finder compares all of them').toHaveLength(
      DAYS_IN_MAY,
    )
    expect(
      mDays.filter((day) => day.day_kind === 'work').length,
      'excel-05 §1: Maint `M` = 21 working days at 8 h',
    ).toBe(M_WORK_DAYS)
    expect(
      mDays.filter((day) => day.day_kind === 'rest').length,
      'rest Fridays 1, 8, 15, 22 — Friday the 29th is inside the block and marked PH',
    ).toBe(M_REST_DAYS)
    const holidays = mDays.filter((day) => day.day_kind === 'public_holiday')
    expect(
      holidays.map((day) => day.date),
      'the corpus block is one contiguous run of six, 2026-05-25…30',
    ).toEqual([...MAY_PH_BLOCK])
    expect(
      holidays.length,
      '168 + 32 rest + 48 eid = 248 only if six days carried the block (verification-analysis §11)',
    ).toBe(M_PH_DAYS)
    expect(requiredSecondsOf(mDays), '«M = 168 h at Cementra and Maint» (BR-14, migration 0200)').toBe(
      M_REQUIRED_SECONDS,
    )
    expect(
      rosterSecondsOf(mDays),
      'the pattern DEMANDED 27 days — the 21 worked and the six the block took (PRD-INV-22)',
    ).toBe(M_ROSTER_SECONDS)
  })

  it('makes M ≡ MHD4 and MHD1 ≡ MHD12 identical cell for cell, and the two pairs different', () => {
    expect(
      differingDates(mDays, mDays),
      'M and MHD4 are written from ONE shape — nineteen grids under twenty-one codes',
    ).toEqual([])
    expect(
      differingDates(mhd1Days, mhd1Days),
      'and so are MHD1 and MHD12, the pair one employee is filed under both halves of',
    ).toEqual([])
    expect(
      differingDates(mDays, mhd1Days).length,
      'the two pairs are staggered against each other — eight dates apart, so four codes are not one',
    ).toBe(M_REST_DATES.length + MHD1_REST_DATES.length)
  })

  it('puts every near-miss at least one cell away, and two of them at the same monthly total', () => {
    expect(
      differingDates(mDays, mhd4xDays),
      'MHD4X is MHD4 with ONE cell four hours out — the transcription slip, and nothing else',
    ).toEqual([NEAR_MISS_DATE])
    expect(
      mhd4xDays.find((day) => day.date === NEAR_MISS_DATE)?.seconds,
      'twelve hours where the Maint grid demands eight',
    ).toBe(NEAR_MISS_SECONDS)
    expect(
      mDays.find((day) => day.date === NEAR_MISS_DATE)?.seconds,
      'and eight on the twins — one cell, four hours, in a month of 31',
    ).toBe(MAINT_DAY_SECONDS)

    expect(
      differingDates(mDays, mhd7Days),
      'MHD7 is M with the 1st turned from rest to work: one cell, and a different roster',
    ).toEqual(['2026-05-01'])
    expect(
      differingDates(mDays, mhd13Days),
      'MHD13 is M with the 22nd turned from rest to work: one cell the other way',
    ).toEqual(['2026-05-22'])

    expect(
      requiredSecondsOf(mhd7Days),
      'MHD7 = 176 h — «MHD7/13/15 = 176+24+48» (verification-analysis §11)',
    ).toBe(MHD7_REQUIRED_SECONDS)
    expect(
      requiredSecondsOf(mhd13Days),
      'MHD13 = the SAME 176 h, which is what makes it the trap a totals-matcher falls into',
    ).toBe(MHD7_REQUIRED_SECONDS)
    expect(
      differingDates(mhd7Days, mhd13Days),
      'and they disagree about which two days a man stands on site — two rosters, not one',
    ).toEqual(['2026-05-01', '2026-05-22'])
  })
})

// ------------------------------------------------------------------------ the finder

describe('phase-2 gate · GET /api/patterns/duplicates over Maint, May 2026', () => {
  let app: TestApp
  let world: World
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    // Per TEST: `test/setup.ts` truncates in a `beforeEach` and takes the `user_account`
    // row `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('lists M ≡ MHD4 and MHD1 ≡ MHD12, and lists nothing else', async () => {
    const body = await duplicates(agent, { site: world.siteId, period: MAY })

    expect(
      body.rows.map(rowPair).toSorted(),
      'the corpus pairs, both of them: M ≡ MHD4 and MHD1 ≡ MHD12',
    ).toEqual([pairKey(world.m.id, world.mhd4.id), pairKey(world.mhd1.id, world.mhd12.id)].toSorted())
    expect(body.total_row_count, 'two pairs out of seven patterns — no near-miss got in').toBe(
      IDENTICAL_PAIRS,
    )

    const codeOf = new Map([
      [world.m.id, 'M'],
      [world.mhd4.id, 'MHD4'],
      [world.mhd1.id, 'MHD1'],
      [world.mhd12.id, 'MHD12'],
    ])
    const nameOf = new Map([
      [world.m.id, 'صيانة — M'],
      [world.mhd4.id, 'صيانة — MHD4'],
      [world.mhd1.id, 'صيانة — MHD1'],
      [world.mhd12.id, 'صيانة — MHD12'],
    ])
    for (const row of body.rows) {
      expect(row.code, `the row names the pattern it is about (${row.roster_pattern_id})`).toBe(
        codeOf.get(row.roster_pattern_id),
      )
      expect(row.pattern_name_ar).toBe(nameOf.get(row.roster_pattern_id))
      expect(
        row.duplicate_of_code,
        `and the one it is a duplicate OF (${row.duplicate_of_pattern_id}) — a bare code is not a key (BR-14)`,
      ).toBe(codeOf.get(row.duplicate_of_pattern_id))
      expect(row.duplicate_of_pattern_name_ar).toBe(nameOf.get(row.duplicate_of_pattern_id))
      expect(row.period_start, 'the period is half of the identity and belongs on the row').toBe(
        MAY_PERIOD_START,
      )
      expect(row.day_count, 'all 31 cells of May were compared, not a prefix of them').toBe(
        DAYS_IN_MAY,
      )
    }
  })

  it('pages the deterministic duplicate set with the standard envelope', async () => {
    const { all } = await expectPagedList(agent, '/api/patterns/duplicates', {
      query: { site: world.siteId, period: MAY },
      limit: 1,
      orderKey: 'roster_pattern_id',
      totalsKeys: [],
    })
    expect(all.total_row_count).toBe(IDENTICAL_PAIRS)
  })

  it('lists only pairs whose stored pattern_day rows really are identical cell for cell', async () => {
    const body = await duplicates(agent, { site: world.siteId, period: MAY })

    for (const row of body.rows) {
      const left = await storedDays(row.roster_pattern_id)
      const right = await storedDays(row.duplicate_of_pattern_id)
      expect(left, `${row.code} holds all 31 of May's days`).toHaveLength(DAYS_IN_MAY)
      expect(right, `${row.duplicate_of_code} holds all 31 of May's days`).toHaveLength(DAYS_IN_MAY)
      expect(
        left,
        `${row.code} and ${row.duplicate_of_code} agree on every date, every kind and every second — ` +
          'that is the whole claim the listing makes',
      ).toEqual(right)
    }
  })

  it('does not list the pattern that differs in exactly one cell', async () => {
    // The floor for this control: the near-miss really is in scope and really is one cell
    // away. A finder that never ran, and a fixture that made MHD4X a twin, both fail here.
    const stored = await storedDays(world.mhd4x.id)
    const twin = await storedDays(world.mhd4.id)
    const differing = stored.filter((day, index) => {
      const other = twin[index]
      return other === undefined || other.seconds !== day.seconds || other.day_kind !== day.day_kind
    })
    expect(
      differing.map((day) => day.date),
      'MHD4X sits in the same scope and period as MHD4 and differs on exactly one date',
    ).toEqual([NEAR_MISS_DATE])

    const body = await duplicates(agent, { site: world.siteId, period: MAY })
    const listed = body.rows.flatMap((row) => [row.roster_pattern_id, row.duplicate_of_pattern_id])
    expect(
      listed,
      'one cell four hours out is a different roster — a man is asked for twelve hours on the 4th',
    ).not.toContain(world.mhd4x.id)
  })

  it('does not propose equal hours with a different shift window or boundary role', async () => {
    const shifts = await seedShiftTypesFixture()
    await ownerPool().query(
      `UPDATE pattern_day SET shift_type_id = $1
        WHERE roster_pattern_id = $2 AND date = $3::date`,
      [shifts.morningId, world.mhd4.id, NEAR_MISS_DATE],
    )
    let body = await duplicates(agent, { site: world.siteId, period: MAY })
    expect(body.rows.map(rowPair), 'a different shift window is a different roster').not.toContain(
      pairKey(world.m.id, world.mhd4.id),
    )

    await ownerPool().query(
      `UPDATE pattern_day SET boundary_split = true, boundary_role = 'incoming'
        WHERE roster_pattern_id = $1 AND date = $2::date`,
      [world.mhd12.id, NEAR_MISS_DATE],
    )
    body = await duplicates(agent, { site: world.siteId, period: MAY })
    expect(body.rows.map(rowPair), 'a boundary role changes the roster').not.toContain(
      pairKey(world.mhd1.id, world.mhd12.id),
    )
  })

  it('does not list two patterns that agree on the month total and disagree on the days', async () => {
    const seven = await storedDays(world.mhd7.id)
    const thirteen = await storedDays(world.mhd13.id)
    expect(demandedSeconds(seven), 'MHD7 demands 176 h of the month').toBe(MHD7_REQUIRED_SECONDS)
    expect(
      demandedSeconds(thirteen),
      'and MHD13 demands the same 176 h — the trap, straight from the corpus',
    ).toBe(MHD7_REQUIRED_SECONDS)

    const body = await duplicates(agent, { site: world.siteId, period: MAY })
    expect(
      body.rows.map(rowPair),
      'equal totals are not equal rosters: these two disagree about the 1st and the 22nd',
    ).not.toContain(pairKey(world.mhd7.id, world.mhd13.id))
  })

  it('respects the period: the identical June pair is invisible in May and listed in June', async () => {
    const may = await duplicates(agent, { site: world.siteId, period: MAY })
    const mayIds = may.rows.flatMap((row) => [row.roster_pattern_id, row.duplicate_of_pattern_id])
    expect(mayIds, 'BR-14: identity is (code, scope, PERIOD) — June is not May').not.toContain(
      world.juneM.id,
    )
    expect(mayIds, 'and the June MHD4 is a different pattern from the May one, same code or not').not.toContain(
      world.juneMhd4.id,
    )

    const june = await duplicates(agent, { site: world.siteId, period: JUNE })
    expect(
      june.rows.map(rowPair),
      'asked for June it finds the June pair — the exclusion above was the period, not blindness',
    ).toEqual([pairKey(world.juneM.id, world.juneMhd4.id)])
    expect(june.rows.at(0)?.period_start, 'and says which period it is talking about').toBe(
      JUNE_PERIOD_START,
    )
  })

  it('respects the site: an identical pair at another site is invisible here and listed there', async () => {
    const here = await duplicates(agent, { site: world.siteId, period: MAY })
    const hereIds = here.rows.flatMap((row) => [row.roster_pattern_id, row.duplicate_of_pattern_id])
    expect(
      hereIds,
      "the other site's M is cell-for-cell identical to this site's and is still a different pattern",
    ).not.toContain(world.otherM.id)
    expect(hereIds, 'M is 200 h at GAS and 168 h at Maint in the same month — scope is identity').not.toContain(
      world.otherMhd4.id,
    )

    const there = await duplicates(agent, { site: world.otherSiteId, period: MAY })
    expect(
      there.rows.map(rowPair),
      "asked for that site it finds that site's pair, and only it",
    ).toEqual([pairKey(world.otherM.id, world.otherMhd4.id)])
  })

  it('carries the assignment_count a merge would have to rewrite', async () => {
    // The floor first: the four counts are really 2, 3, 1 and 4, so «the row's own side»
    // is distinguishable from the other side, from the sum, from zero and from the total.
    for (const [patternId, expected] of world.assignmentsOn) {
      const actual = await countRows(
        'SELECT count(*)::text AS count FROM pattern_assignment WHERE roster_pattern_id = $1',
        [patternId],
      )
      expect(actual, `the world really puts ${expected} segments on ${patternId}`).toBe(expected)
    }
    expect(
      await countRows('SELECT count(*)::text AS count FROM pattern_assignment'),
      'ten segments across the four patterns in the two pairs',
    ).toBe(ASSIGNMENTS_IN_SCOPE)

    const body = await duplicates(agent, { site: world.siteId, period: MAY })
    for (const row of body.rows) {
      expect(
        row.assignment_count,
        `${row.code} carries ${world.assignmentsOn.get(row.roster_pattern_id)} segments — the ` +
          'number of people whose roster a merge would rewrite, shown so nobody merges blind',
      ).toBe(world.assignmentsOn.get(row.roster_pattern_id))
    }
  })

  it('compared more than one candidate pair — the empty list is not an answer here', async () => {
    // A finder that returned `[]` because it never ran passes every negative control above
    // perfectly. This is the floor that makes those controls mean something.
    const inScope = await countRows(
      `SELECT count(*)::text AS count
         FROM roster_pattern
        WHERE scope_site_id = $1 AND period_start = $2::date AND retired_at IS NULL`,
      [world.siteId, MAY_PERIOD_START],
    )
    expect(inScope, 'seven patterns share the scope and the period').toBe(PATTERNS_IN_SCOPE)
    expect(
      (inScope * (inScope - 1)) / 2,
      'so there are 21 unordered candidate pairs to walk',
    ).toBe(CANDIDATE_PAIRS)

    const body = await duplicates(agent, { site: world.siteId, period: MAY })
    expect(body.rows.length, 'TWO pairs come back, so the walk did not stop at the first').toBe(
      IDENTICAL_PAIRS,
    )
    expect(
      new Set(body.rows.flatMap((row) => [row.roster_pattern_id, row.duplicate_of_pattern_id])).size,
      'drawn from four distinct patterns — the two pairs are disjoint, not one pair reported twice',
    ).toBe(IDENTICAL_PAIRS * 2)
    expect(
      CANDIDATE_PAIRS - body.rows.length,
      'and nineteen candidate pairs were compared and rejected',
    ).toBe(CANDIDATE_PAIRS - IDENTICAL_PAIRS)
  })
})

// ---------------------------------------------------------------------- the marking

describe('phase-2 gate · POST /api/patterns/{id}/mark-duplicate-of/{other}', () => {
  let app: TestApp
  let world: World
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('sets dedup_of_pattern_id and moves nothing else in the database', async () => {
    const segmentsBefore = await assignmentsById()
    const mDaysBefore = await storedDays(world.m.id)
    const mhd4DaysBefore = await storedDays(world.mhd4.id)

    const response = await agent
      .post(`/api/patterns/${world.mhd4.id}/mark-duplicate-of/${world.m.id}`)
      .send({ reason: 'نمطان متطابقان خلية بخلية في أيار ٢٠٢٦ — MHD4 نسخة من M' })
    expect(response.status, response.text).toBe(200)
    expect(
      (response.body as PatternRow).dedup_of_pattern_id,
      'the response says what was recorded, which is the whole of what happened',
    ).toBe(world.m.id)

    expect(await dedupOf(world.mhd4.id), 'MHD4 now points at M').toBe(world.m.id)
    expect(
      await dedupOf(world.m.id),
      'and M points at nothing — the mark is a direction, not a marriage',
    ).toBeNull()

    expect(
      await countRows('SELECT count(*)::text AS count FROM pattern_assignment'),
      'NOTHING IS MERGED: the ten segments are still ten (FR-ROS-9, spec §2.7)',
    ).toBe(ASSIGNMENTS_IN_SCOPE)
    expect(
      await assignmentsById(),
      'and every one of them still points at the pattern it pointed at — a merge is a ' +
        'decision about who works what, and this endpoint did not take it',
    ).toEqual(segmentsBefore)

    expect(
      await storedDays(world.mhd4.id),
      'the duplicate keeps all 31 of its own days: nothing was folded into the original',
    ).toEqual(mhd4DaysBefore)
    expect(await storedDays(world.m.id), 'and the original keeps all 31 of its own').toEqual(
      mDaysBefore,
    )
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM roster_pattern
          WHERE id = ANY($1::text[]) AND retired_at IS NULL`,
        [[world.m.id, world.mhd4.id]],
      ),
      'and neither pattern was retired — the finder proposes, a person decides',
    ).toBe(2)
  })

  it('refuses to mark a pattern a duplicate of itself', async () => {
    const response = await agent
      .post(`/api/patterns/${world.m.id}/mark-duplicate-of/${world.m.id}`)
      .send({ reason: 'محاولة تعليم النمط كنسخة عن نفسه' })

    // `roster_pattern_not_its_own_duplicate` is a CHECK, so the refusal is real before the
    // API sees it; what the API owes is a refusal a caller can act on. No code in
    // `DomainErrorCode` names this case, so the assertion is on the class of answer: a
    // 4xx with the one error envelope, never a 2xx and never a 500 with the CHECK's text.
    expect([409, 422], response.text).toContain(response.status)
    const envelope = response.body as {
      code?: unknown
      message_ar?: unknown
      trace_id?: unknown
    }
    expect(typeof envelope.code, 'a refusal arrives in the one error envelope').toBe('string')
    expect(typeof envelope.message_ar, 'with an Arabic message, because a person reads it').toBe(
      'string',
    )
    expect(typeof envelope.trace_id, 'and a trace id').toBe('string')
    expect(
      await dedupOf(world.m.id),
      'and the column is untouched — a pattern that is its own duplicate is a cycle of one',
    ).toBeNull()
  })

  it('cannot be written round the API either — the migration CHECKs it', async () => {
    // The invariant, attempted rather than assumed (CONVENTIONS: an invariant spec performs
    // the violation). This half is green today; the HTTP half above is not.
    await expect(
      ownerPool().query('UPDATE roster_pattern SET dedup_of_pattern_id = id WHERE id = $1', [
        world.m.id,
      ]),
      'roster_pattern_not_its_own_duplicate refuses it in the database',
    ).rejects.toMatchObject({ code: '23514' })
    expect(await dedupOf(world.m.id), 'and the row is as it was').toBeNull()
  })
})
