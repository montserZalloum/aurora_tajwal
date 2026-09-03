import { putPatternDaysSchema } from '@tajwal/contracts'
import type {
  GenerateInput,
  GenerateSummary,
  PatternRow,
  RequiredHoursResponse,
  RosterHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  corpusMonth,
  datesOf,
  isoWeekday,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type CorpusCell,
  type DaySpec,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case **B9**, `docs/requirements.md` line 489:
 *
 *   > | B9 | 16h shifts real: Golden S1/S2 guards (256/240h) paid full salary at pattern
 *   > completion | 16h shifts + shift completion | Golden |
 *
 * Phase-2 exit gate, `gate.md` §2 — `cases/b/b9-sixteen-hour-shifts.spec.ts`:
 *
 *   > Golden S1 = 16 × 16 h = 256 h and S2 = 15 × 16 h = 240 h for May 2026; a 16-hour
 *   > `pattern_day` is accepted; the 12h×27d daily K = 324 h
 *
 * ## The corpus failure: a system built around the twelve-hour shift
 *
 * Every previous artefact in this project reasons in eights and twelves. The prototype's
 * shift catalogue holds `SH-D8` and `SH-D12`; the Phosphate plan that consumed the last
 * engagement is 12 h days and 6 h handover Sundays; `analysis`'s worked examples are 8 ×
 * 21 and 12 × 27. Golden's guards are none of those. They stand 06:00 to 22:00 — sixteen
 * hours, 57,600 seconds — and there are two crews of them covering one gate between them
 * for the whole of May 2026.
 *
 * A `CHECK (seconds <= 43200)` on `pattern_day`, written by anyone who had only ever read
 * the Phosphate sheet, would have made HALF OF ONE CLIENT'S ROSTER UNREPRESENTABLE, and
 * would have done it in a migration nobody would think to question. So the first thing
 * this file asserts is the least interesting-looking one: the schema takes a sixteen-hour
 * day, and it takes it because the bound is a calendar day and not somebody's idea of a
 * long shift.
 *
 * ## S1 and S2 are ONE cycle, not two tables
 *
 * `S1` works 1, 2, 10–16 and 24–30 May; `S2` works 3–9, 17–23 and 31. Written out as two
 * columns of a workbook they look like two rosters that happen to interlock. They are one
 * fourteen-day cycle — `[guard 7, rest 7]`, boundary Sunday, anchored 2026-04-26 — read at
 * crew offsets 0 and 7, exactly as Phosphate's A and B crews are one cycle read half a
 * rotation apart. That claim is falsifiable and this file falsifies it: the two generated
 * vectors must PARTITION May, every one of the thirty-one days demanded by exactly one
 * crew and by no more than one. Two hand-authored tables would drift; a cycle cannot.
 *
 * And the boundary day transfers WHOLE. The guard shift's `handover_moment` is NULL — the
 * gate is not handed over mid-shift, it is handed over at 22:00 when it closes — so the
 * five block-boundary Sundays of May carry a full 57,600 s and `boundary_split = false`.
 * The same cycle shape on Phosphate's morning shift produces 21,600 s and a split on every
 * one of them. The difference is two columns of `shift_type` and no code at all
 * (`FR-ROS-3a`), and that is what makes «any shift length (8/10/12/16)» in spec §2.1 a
 * property rather than a promise.
 *
 * ## Golden marks no public holiday, and that shows up as an equality
 *
 * Golden's May sheet leaves the Eid block 25–30 as BLANK REST — case B7's second
 * convention, against Maint and Cementra which stamp `PH` across the same six dates. There
 * is therefore no holiday calendar in this world, on purpose, and Golden's monthly `M`
 * comes out with **المطلوب = `roster_hours` = 168 h**. That equality is the convention
 * stated as an arithmetic: nothing left المطلوب because nothing was ever marked as leaving
 * it. Beside it this file seeds the OTHER convention over the same eight-hour shape and
 * watches the same 168 h of المطلوب come back with a strictly larger `roster_hours` — one
 * month, one number owed, two numbers rostered (`PRD-INV-22`).
 *
 * ## Sixteen against eight
 *
 * The last case is the reason B9 is in the bank at all. In one May, at one client, `S1`
 * demands 256 h of a guard and `M` demands 168 h of a monthly staffer — 88 hours apart,
 * 52 % more roster for the same calendar. «Paid full salary at pattern completion» is a
 * pay model built on exactly that gap (phase 5 owns it), and a system that treated 256 h
 * as 168 h plus overtime, or as 168 h rounded, would be wrong about a third of a guard's
 * month every month.
 *
 * Red until **P2-T04** (`POST /api/cycles/{id}/generate` — no rostering controller is
 * registered and `generateFromCycle` throws "P2-T04 owes it"), **P2-T05**
 * (`GET /api/patterns`) and **P2-T09** (`GET /api/required-hours`, `GET /api/roster-hours`).
 * The two schema describes below run green today; they are the premise the rest stands on.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every number here comes from the Golden May 2026 sheet as `gate.md` §2 records it, or
// from the corpus shapes it names. None is an implementation's, and each is derived only
// from a day count and a shift length that the corpus states (CONVENTIONS §5).

const HOUR = 3600

/** Golden's guard shift: 06:00–22:00, sixteen hours, handed over when the gate closes. */
const GUARD_DAY_SECONDS = 16 * HOUR // 57,600

/** The cycle's phase (PD-58). A Sunday, and outside May — 1 and 2 May are a block's tail. */
const GUARD_ANCHOR = '2026-04-26'

/** ISO Sunday. `cycle_definition_anchor_on_boundary` requires the anchor to fall on it. */
const SUNDAY = 7

/** ISO Friday — the rest weekday of every monthly pattern in the corpus. */
const FRIDAY = 5

/** May 2026 has thirty-one days and five Sundays, and every Sunday is a block boundary. */
const MAY_DAYS = 31
const MAY_SUNDAYS = [
  '2026-05-03',
  '2026-05-10',
  '2026-05-17',
  '2026-05-24',
  '2026-05-31',
] as const

/**
 * `S1` — crew offset 0. Blocks 04-26…05-02, 05-10…05-16 and 05-24…05-30; the May part of
 * them is these sixteen dates. 16 × 16 h = 256 h.
 */
const S1_WORK_DATES = [
  '2026-05-01',
  '2026-05-02',
  '2026-05-10',
  '2026-05-11',
  '2026-05-12',
  '2026-05-13',
  '2026-05-14',
  '2026-05-15',
  '2026-05-16',
  '2026-05-24',
  '2026-05-25',
  '2026-05-26',
  '2026-05-27',
  '2026-05-28',
  '2026-05-29',
  '2026-05-30',
] as const
const S1_SECONDS = 921_600

/**
 * `S2` — the SAME cycle at crew offset 7. Blocks 05-03…05-09, 05-17…05-23 and
 * 05-31…06-06; fifteen of those days fall in May. 15 × 16 h = 240 h.
 */
const S2_WORK_DATES = [
  '2026-05-03',
  '2026-05-04',
  '2026-05-05',
  '2026-05-06',
  '2026-05-07',
  '2026-05-08',
  '2026-05-09',
  '2026-05-17',
  '2026-05-18',
  '2026-05-19',
  '2026-05-20',
  '2026-05-21',
  '2026-05-22',
  '2026-05-23',
  '2026-05-31',
] as const
const S2_SECONDS = 864_000

/** Golden `M`: 8 h on 21 days = 168 h. Rest on the five Fridays and on the Eid block. */
const M_SECONDS = 604_800
const M_WORK_DAYS = 21

/**
 * Golden `K`: 12 h on 27 days = 324 h. Rest on 1, 8, 27 and 29 — an IRREGULAR set, not a
 * weekday rule: Fridays 15 and 22 are worked and Wednesday 27 is not.
 */
const K_SECONDS = 1_166_400
const K_WORK_DAYS = 27
const K_REST_DATES = ['2026-05-01', '2026-05-08', '2026-05-27', '2026-05-29'] as const

/** The Fridays `K` works and every other monthly pattern rests. */
const K_WORKED_FRIDAYS = ['2026-05-15', '2026-05-22'] as const

/** 256 h − 168 h. The same May, the same client, 52 % more roster. */
const GUARD_OVER_MONTHLY_SECONDS = 316_800

/** A day cannot be longer than a day. The only bound `pattern_day` actually carries. */
const A_CALENDAR_DAY = 86_400

const CHECK_VIOLATION = '23514'

/**
 * Golden's `K` row of the May sheet, transcribed cell for cell: a number is worked hours,
 * `null` is a blank rest cell. Written out longhand rather than derived from
 * `K_REST_DATES`, because the shape of this row IS the case — four holes in no pattern —
 * and a reader has to be able to count them.
 */
const K_CELLS: readonly CorpusCell[] = [
  null, 12, 12, 12, 12, 12, 12, null, 12, 12, 12, 12, 12,
  12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12,
  null, 12, null, 12, 12,
]

// ------------------------------------------------------------------- the day shapes

/**
 * Golden's monthly `M` — eight hours, Fridays off, and the Eid block as PLAIN REST.
 *
 * `restDates` and not `publicHolidays`: that one argument is case B7's second convention.
 * Golden's sheet has no `PH` cell anywhere in May, so nothing here may become a
 * `public_holiday` day, and المطلوب and `roster_hours` must come out equal.
 */
function goldenM(shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(MAY, {
    hours: 8,
    restWeekdays: [FRIDAY],
    restDates: MAY_PH_BLOCK,
    shiftTypeId,
  })
}

/**
 * THE CONTROL, and it is not Golden's. The same eight-hour shape under Maint's and
 * Cementra's convention: the Eid block marked `PH` over days the pattern WOULD have
 * worked (PD-66 leaves Friday the 29th as rest either way).
 *
 * It exists so that «المطلوب equals `roster_hours` for Golden» is a statement about
 * Golden. An implementation that had collapsed the two quantities into one walk — the
 * exact v1.0 defect PRD-INV-22 was written about — would satisfy the equality on every
 * pattern in this file for free. It cannot satisfy it here. The absolute size of the gap
 * belongs to `b7-ph-marking-conventions.spec.ts`; what this file needs is that there IS
 * one, on the same month, at the same المطلوب.
 */
function maintConventionM(shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(MAY, {
    hours: 8,
    restWeekdays: [FRIDAY],
    publicHolidays: MAY_PH_BLOCK,
    shiftTypeId,
  })
}

/** Golden's `K` — 12 h dailies with four irregular rest days. */
function goldenK(shiftTypeId: string | null): DaySpec[] {
  return corpusMonth(MAY, K_CELLS, shiftTypeId)
}

// ------------------------------------------------------------------- the detectors

type Partition = { doubled: string[]; uncovered: string[] }

/**
 * Reads two crews' worked dates against the calendar and reports where they fail to
 * partition it: days two crews are both on the gate, and days nobody is.
 *
 * Written as a function with a return value rather than as a chain of `expect`s so that
 * the positive control below can feed it a pair that is NOT a partition and watch it say
 * so. A detector that is only ever shown clean data reports clean data forever.
 */
function partitionOfMay(first: readonly string[], second: readonly string[]): Partition {
  const a = new Set(first)
  const b = new Set(second)
  const doubled: string[] = []
  const uncovered: string[] = []
  for (const date of datesOf(MAY)) {
    const crews = (a.has(date) ? 1 : 0) + (b.has(date) ? 1 : 0)
    if (crews > 1) doubled.push(date)
    if (crews === 0) uncovered.push(date)
  }
  return { doubled, uncovered }
}

// ----------------------------------------------------------------------- the world

type World = {
  org: OrgFixture
  shifts: ShiftTypesFixture
  /** The fourteen-day guard cycle both crews are read from. */
  cycleId: string
  /** Golden's authored monthly patterns, and the Maint-convention control beside them. */
  mPatternId: string
  kPatternId: string
  controlPatternId: string
  /** One contract per pattern, every one of them live for the whole of May. */
  s1ContractId: string
  s2ContractId: string
  mContractId: string
  kContractId: string
  controlContractId: string
}

/** Employed well before May and never closed: `employed_days` is the whole month for all five. */
const HIRED_BEFORE_MAY = '2026-01-01'
const MAY_FIRST = '2026-05-01'

/**
 * Golden's guard cycle, inserted here rather than added to `fixtures/p2/index.ts`.
 *
 * `seedCycleFixture()` holds Phosphate's three cycles and GAS's one — the cycles the rest
 * of the phase needs. This one is B9's alone, and the fixture module is not this file's to
 * edit. It is written exactly as that builder writes its own rows, including the anchor
 * that falls outside the generated range: 1 and 2 May are the tail of a block that began
 * on 26 April, and a generator that took its phase from the range instead of from the
 * anchor gets those two days wrong and nothing else (PD-58).
 */
async function seedGuardCycle(siteId: string, guardShiftTypeId: string): Promise<string> {
  const id = fixtureId('CYC', 9)
  await ownerPool().query(
    `INSERT INTO cycle_definition
       (id, scope_site_id, scope_department_id, code, name_ar, cycle_length_days,
        boundary_day, anchor_date, shift_sequence, transition_day_rule, created_by)
     VALUES ($1, $2, NULL, 'CY-GOLD-G16', 'جولدن — حراسة ٧ عمل / ٧ راحة', 14, $3,
             $4::date, $5::jsonb, 'split_at_handover', 'fixture')
     ON CONFLICT (id) DO NOTHING`,
    [
      id,
      siteId,
      SUNDAY,
      GUARD_ANCHOR,
      JSON.stringify([
        { shift_type_id: guardShiftTypeId, days: 7 },
        { shift_type_id: null, days: 7 },
      ]),
    ],
  )
  return id
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const cycleId = await seedGuardCycle(org.siteId, shifts.guardId)

  const scope = { siteId: org.siteId, departmentId: org.openDepartmentId }

  const m = await seedPatternFixture({
    n: 1,
    code: 'M',
    nameAr: 'جولدن — شهري ٨ ساعات',
    ...scope,
    days: goldenM(shifts.officeId),
  })
  const k = await seedPatternFixture({
    n: 2,
    code: 'K',
    nameAr: 'جولدن — يوميات ١٢ ساعة',
    ...scope,
    days: goldenK(shifts.dailyId),
  })
  const control = await seedPatternFixture({
    n: 3,
    code: 'M-PH',
    nameAr: 'نفس الشكل بترميز العطلة — للمقارنة',
    ...scope,
    days: maintConventionM(shifts.officeId),
  })

  const contracts: string[] = []
  for (const n of [1, 2, 3, 4, 5]) {
    const contract = await seedContractFixture({
      n,
      ...scope,
      effectiveFrom: HIRED_BEFORE_MAY,
    })
    contracts.push(contract.id)
  }
  const [s1ContractId, s2ContractId, mContractId, kContractId, controlContractId] = contracts as [
    string,
    string,
    string,
    string,
    string,
  ]

  // The three authored patterns get their segments now; S1 and S2 get theirs after the
  // generator has produced the patterns to point at.
  await seedAssignmentFixture({
    n: 3,
    employmentContractId: mContractId,
    rosterPatternId: m.id,
    validFrom: MAY_FIRST,
  })
  await seedAssignmentFixture({
    n: 4,
    employmentContractId: kContractId,
    rosterPatternId: k.id,
    validFrom: MAY_FIRST,
  })
  await seedAssignmentFixture({
    n: 5,
    employmentContractId: controlContractId,
    rosterPatternId: control.id,
    validFrom: MAY_FIRST,
  })

  return {
    org,
    shifts,
    cycleId,
    mPatternId: m.id,
    kPatternId: k.id,
    controlPatternId: control.id,
    s1ContractId,
    s2ContractId,
    mContractId,
    kContractId,
    controlContractId,
  }
}

// ------------------------------------------------------------------- the endpoints

/** R-2's request: one cycle, two crews, one month. */
function generateRequest(): GenerateInput {
  return {
    from: MAY_FIRST,
    to: '2026-05-31',
    period_kind: 'monthly_slice',
    crew_offsets: [0, 7],
    pattern_codes: ['S1', 'S2'],
  }
}

type Guards = { summary: GenerateSummary; s1PatternId: string; s2PatternId: string }

/**
 * Generates both crews and opens a segment for each guard's contract.
 *
 * The two patterns are told apart by `crew_offset` and never by their position in the
 * response array: «the pattern at index 0 is S1» is an assumption about ordering, and the
 * property under test is that offset 0 and offset 7 produce two DIFFERENT calendars.
 */
async function generateGuards(agent: Agent, world: World): Promise<Guards> {
  const response = await agent.post(`/api/cycles/${world.cycleId}/generate`).send(generateRequest())
  expect(response.status, response.text).toBeLessThan(300)
  const summary = response.body as GenerateSummary

  const s1 = summary.patterns.find((pattern) => pattern.crew_offset === 0)
  const s2 = summary.patterns.find((pattern) => pattern.crew_offset === 7)
  if (!s1 || !s2) throw new Error('generate returned no pattern for crew offset 0 and/or 7')

  await seedAssignmentFixture({
    n: 1,
    employmentContractId: world.s1ContractId,
    rosterPatternId: s1.roster_pattern_id,
    validFrom: MAY_FIRST,
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: world.s2ContractId,
    rosterPatternId: s2.roster_pattern_id,
    validFrom: MAY_FIRST,
  })

  return { summary, s1PatternId: s1.roster_pattern_id, s2PatternId: s2.roster_pattern_id }
}

type DayRow = {
  date: string
  day_kind: string
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: string | null
}

async function patternDays(rosterPatternId: string): Promise<DayRow[]> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds, shift_type_id,
            boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [rosterPatternId],
  )
  return rows
}

/** The dates a pattern actually demands work on — `rest` days are not «zero», they are absent. */
const workedDates = (days: readonly DayRow[]): string[] =>
  days.filter((day) => day.day_kind !== 'rest').map((day) => day.date)

const dayOf = (days: readonly DayRow[], date: string): DayRow | undefined =>
  days.find((day) => day.date === date)

/** The dates a projection's own trace says work was demanded on. */
const demandedDates = (row: RequiredHoursResponse): string[] =>
  row.breakdown.filter((entry) => entry.required_seconds > 0).map((entry) => entry.date)

/** Every day any of these patterns had generated as a handover half. Scoped, so it is scannable. */
async function splitDays(patternIds: readonly string[]): Promise<string[]> {
  const { rows } = await ownerPool().query<{ date: string }>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date
       FROM pattern_day
      WHERE roster_pattern_id = ANY($1::text[]) AND boundary_split
      ORDER BY date`,
    [[...patternIds]],
  )
  return rows.map((row) => row.date)
}

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

/** R-3's list. `period` is mandatory (BR-14) and Golden holds two `M`-shaped rows for May. */
async function patternsAtGolden(agent: Agent, siteId: string): Promise<Map<string, PatternRow>> {
  const response = await agent.get('/api/patterns').query({ site: siteId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: PatternRow[] }
  return new Map(body.rows.map((row) => [row.code, row]))
}

// ------------------------------------------------------------------------- the cases

describe('case B9 · sixteen hours is a day this schema can hold', () => {
  // Green today, and the premise everything below rests on. `pattern_day.seconds` is
  // bounded by a CALENDAR DAY and by nothing else; a bound anybody wrote from the
  // Phosphate sheet would sit at twelve hours and silently delete this client.

  it('accepts a 57,600-second pattern_day and refuses one longer than a day', async () => {
    const org = await seedOrgFixture()
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const probe = await seedPatternFixture({
      n: 9,
      code: 'B9-PROBE',
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      days: [],
      periodStart: MAY_FIRST,
      periodEnd: '2026-05-31',
    })

    await ownerPool().query(
      `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id)
       VALUES ($1, $2::date, 'work', $3, $4)`,
      [probe.id, MAY_FIRST, GUARD_DAY_SECONDS, shifts.guardId],
    )
    const stored = await patternDays(probe.id)
    expect(
      stored.map((day) => day.seconds),
      'a sixteen-hour shift is a day somebody actually works, and it is stored as itself — ' +
        'a CHECK capping the column at twelve would have made half of Golden unrepresentable',
    ).toEqual([GUARD_DAY_SECONDS])

    // The positive control. Everything above is satisfied by a table with no CHECK at all,
    // which is a different defect wearing the same green tick: the bound has to BE there,
    // and it has to be the calendar day.
    await expect(
      ownerPool().query(
        `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id)
         VALUES ($1, '2026-05-02'::date, 'work', $2, $3)`,
        [probe.id, A_CALENDAR_DAY + 1, shifts.guardId],
      ),
      'a day longer than a day is still refused — `pattern_day_seconds_sane` is live',
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })

    await expect(
      ownerPool().query(
        `INSERT INTO pattern_day (roster_pattern_id, date, day_kind, seconds, shift_type_id)
         VALUES ($1, '2026-05-03'::date, 'rest', $2, $3)`,
        [probe.id, GUARD_DAY_SECONDS, shifts.guardId],
      ),
      'and sixteen hours on a REST day is refused too — the column is checked, not merely wide',
    ).rejects.toMatchObject({ code: CHECK_VIOLATION })
  })

  it('carries the guard shift as a sixteen-hour window with no handover at all', async () => {
    const org = await seedOrgFixture()
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const { rows } = await ownerPool().query<{
      code: string
      window_start: string
      window_end: string
      nominal_seconds: number
      handover_moment: string | null
      crosses_midnight: boolean
    }>(
      `SELECT code, window_start::text AS window_start, window_end::text AS window_end,
              nominal_seconds, handover_moment::text AS handover_moment, crosses_midnight
         FROM shift_type WHERE id = $1`,
      [shifts.guardId],
    )
    const guard = rows.at(0)

    expect(guard?.nominal_seconds, '06:00 to 22:00 is sixteen hours and the window says so').toBe(
      GUARD_DAY_SECONDS,
    )
    expect(guard?.window_start).toBe('06:00:00')
    expect(guard?.window_end).toBe('22:00:00')
    expect(guard?.crosses_midnight, 'the gate closes at 22:00; nothing runs into tomorrow').toBe(
      false,
    )
    expect(
      guard?.handover_moment,
      'no handover: the relieving crew arrives when the shift ENDS, so a block transfers ' +
        'whole and no boundary day is ever split (FR-ROS-3a)',
    ).toBeNull()
  })

  it('accepts sixteen hours through the wire contract as well as through the column', () => {
    // `PUT /patterns/{id}/days` is the authored-pattern editor R-3 posts. A bound of twelve
    // here would refuse the same day the database above accepts, which is the same defect
    // one layer up and considerably harder to find.
    const accepted = putPatternDaysSchema.safeParse({
      days: [{ date: MAY_FIRST, day_kind: 'work', seconds: GUARD_DAY_SECONDS }],
    })
    expect(accepted.success, 'the day editor takes a sixteen-hour day').toBe(true)

    const refused = putPatternDaysSchema.safeParse({
      days: [{ date: MAY_FIRST, day_kind: 'work', seconds: A_CALENDAR_DAY + 1 }],
    })
    expect(
      refused.success,
      'and still refuses more than a calendar day — the bound exists, it is just not twelve',
    ).toBe(false)
  })
})

describe('case B9 · Golden’s May 2026, before an endpoint is called', () => {
  // The corpus shapes and their arithmetic, asserted against the fixture module's own pure
  // functions. If these are wrong, every number below is a claim about the wrong month.

  it('has the two guard crews partitioning the month between them', () => {
    expect(S1_WORK_DATES, 'S1 stands sixteen days of May').toHaveLength(16)
    expect(S2_WORK_DATES, 'S2 stands fifteen').toHaveLength(15)
    expect(
      S1_WORK_DATES.length + S2_WORK_DATES.length,
      'and the two together are the month — one gate, covered every day, by one crew',
    ).toBe(MAY_DAYS)

    expect(
      partitionOfMay(S1_WORK_DATES, S2_WORK_DATES),
      'no day has both crews on the gate and no day has neither — this is what makes S1 and ' +
        'S2 ONE cycle read at two offsets rather than two tables that happen to interlock',
    ).toEqual({ doubled: [], uncovered: [] })

    // The detector, fed a real violation. `partitionOfMay` returning two empty lists means
    // nothing until it is shown a pair that is not a partition and says so.
    expect(
      partitionOfMay(S1_WORK_DATES, S1_WORK_DATES),
      'one crew counted twice leaves its sixteen days doubly manned and the other fifteen ' +
        'unmanned — a check that reported a clean partition here would report one for anything',
    ).toEqual({ doubled: [...S1_WORK_DATES], uncovered: [...S2_WORK_DATES] })

    expect(
      S1_WORK_DATES.length * GUARD_DAY_SECONDS,
      '16 × 16 h = 256 h — `gate.md` §2’s own number for S1',
    ).toBe(S1_SECONDS)
    expect(S2_WORK_DATES.length * GUARD_DAY_SECONDS, '15 × 16 h = 240 h for S2').toBe(S2_SECONDS)
  })

  it('anchors the cycle on a Sunday outside the month it is generated for', () => {
    expect(
      isoWeekday(GUARD_ANCHOR),
      'the anchor is the boundary weekday — `cycle_definition_anchor_on_boundary` requires it',
    ).toBe(SUNDAY)
    expect(
      MAY_SUNDAYS.map((date) => isoWeekday(date)),
      'and every block boundary inside May is one of these five Sundays',
    ).toEqual(MAY_SUNDAYS.map(() => SUNDAY))
    expect(
      GUARD_ANCHOR < MAY_FIRST,
      '1 and 2 May are the tail of a block that began on 26 April: a generator taking its ' +
        'phase from the requested range instead of from the anchor loses exactly those two days',
    ).toBe(true)
  })

  it('leaves Golden’s Eid block as plain rest, so المطلوب and roster_hours coincide for M', () => {
    const days = goldenM(null)

    expect(
      days.filter((day) => day.day_kind === 'work'),
      'eight hours on twenty-one days: thirty-one less five Fridays and less the Eid block, ' +
        'of which Friday the 29th was already resting (PD-66)',
    ).toHaveLength(M_WORK_DAYS)
    expect(requiredSecondsOf(days), '21 × 8 h = 168 h').toBe(M_SECONDS)
    expect(
      rosterSecondsOf(days),
      'and `roster_hours` is the same 168 h — Golden marks no PH, so nothing ever left المطلوب',
    ).toBe(M_SECONDS)

    const eid = days.filter((day) => MAY_PH_BLOCK.includes(day.date as (typeof MAY_PH_BLOCK)[number]))
    expect(eid.map((day) => day.date), 'all six days of the block are in the month').toEqual([
      ...MAY_PH_BLOCK,
    ])
    expect(
      eid.map((day) => day.day_kind),
      'and every one of them is `rest`, never `public_holiday` — case B7’s second convention',
    ).toEqual(MAY_PH_BLOCK.map(() => 'rest'))

    // The other convention, over the identical eight-hour shape, so the equality above is
    // a fact about Golden rather than about a walk that cannot tell the two quantities apart.
    const control = maintConventionM(null)
    expect(
      requiredSecondsOf(control),
      'Maint marks the same six dates PH and still owes the same 168 h of المطلوب',
    ).toBe(M_SECONDS)
    expect(
      rosterSecondsOf(control),
      'while its `roster_hours` is strictly larger — one month, one number owed, two rostered',
    ).toBeGreaterThan(M_SECONDS)
  })

  it('gives K twenty-seven twelve-hour days and four rest days that follow no weekday rule', () => {
    const days = goldenK(null)

    expect(days.filter((day) => day.day_kind === 'work'), '27 worked days').toHaveLength(K_WORK_DAYS)
    expect(requiredSecondsOf(days), '27 × 12 h = 324 h').toBe(K_SECONDS)
    expect(
      rosterSecondsOf(days),
      'K has no PH either — Golden’s whole May sheet has none',
    ).toBe(K_SECONDS)

    expect(
      days.filter((day) => day.day_kind === 'rest').map((day) => day.date),
      'rest on 1, 8, 27 and 29 — asserted by date because there is no rule to assert',
    ).toEqual([...K_REST_DATES])
    expect(
      K_WORKED_FRIDAYS.map((date) => days.find((day) => day.date === date)?.day_kind),
      'Fridays 15 and 22 are WORKED: a weekday-rest rule fitted to 1 and 8 would take them ' +
        'both away and lose 24 h of a month that has 324',
    ).toEqual(['work', 'work'])
    expect(
      isoWeekday('2026-05-27'),
      'and the 27th, which is rest, is a Wednesday — no weekday explains this set',
    ).toBe(3)
  })
})

describe('case B9 · S1 and S2 generated from one guard cycle', () => {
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
    // Per TEST: `api/test/setup.ts` truncates in a `beforeEach`, and that takes the
    // `user_account` row `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('gives crew offset 0 the sixteen days and crew offset 7 the fifteen', async () => {
    const guards = await generateGuards(agent, world)

    const s1 = await patternDays(guards.s1PatternId)
    const s2 = await patternDays(guards.s2PatternId)

    expect(s1, 'a monthly slice holds one row per day of the month, rest days included').toHaveLength(
      MAY_DAYS,
    )
    expect(s2).toHaveLength(MAY_DAYS)
    expect(
      workedDates(s1),
      'S1 stands 1, 2, 10–16 and 24–30 — the May part of three blocks anchored 26 April',
    ).toEqual([...S1_WORK_DATES])
    expect(
      workedDates(s2),
      'and the SAME cycle at offset 7 stands 3–9, 17–23 and 31 («مرآة»)',
    ).toEqual([...S2_WORK_DATES])

    for (const day of s1.filter((row) => row.day_kind === 'work')) {
      expect(day.seconds, `${day.date} is a whole sixteen-hour guard shift`).toBe(GUARD_DAY_SECONDS)
      expect(
        day.shift_type_id,
        `${day.date} names the shift it was generated from, so R-4 can say which one it is`,
      ).toBe(world.shifts.guardId)
    }
    expect(
      s1.filter((row) => row.day_kind === 'rest').map((row) => row.seconds),
      'a rest day demands nothing (`pattern_day_rest_is_empty`)',
    ).toEqual(Array.from({ length: MAY_DAYS - S1_WORK_DATES.length }, () => 0))
    expect(
      s1.filter((row) => row.day_kind === 'public_holiday'),
      'and no day is a public holiday: this world has no holiday calendar, because Golden’s ' +
        'May sheet has no PH cell in it',
    ).toEqual([])
  })

  it('transfers each block whole — five boundary Sundays and not one split day', async () => {
    const guards = await generateGuards(agent, world)
    const s1 = await patternDays(guards.s1PatternId)
    const s2 = await patternDays(guards.s2PatternId)

    // The floor: the boundary days ARE there. Without this, «no split day» is satisfied by a
    // generator that never noticed a block boundary at all.
    for (const sunday of MAY_SUNDAYS) {
      const arriving = S1_WORK_DATES.includes(sunday as (typeof S1_WORK_DATES)[number]) ? s1 : s2
      const resting = arriving === s1 ? s2 : s1
      expect(
        dayOf(arriving, sunday)?.seconds,
        `${sunday} opens a block, and with no handover moment the whole shift transfers: ` +
          'sixteen hours, not eight — the Phosphate morning crews get 21,600 s on exactly ' +
          'this day, from two columns of shift_type and no code of its own',
      ).toBe(GUARD_DAY_SECONDS)
      expect(dayOf(resting, sunday)?.day_kind, `${sunday} is the other crew’s rest day`).toBe(
        'rest',
      )
    }

    expect(
      await splitDays([guards.s1PatternId, guards.s2PatternId]),
      'and no day of either crew is a handover half',
    ).toEqual([])
    expect(
      [...s1, ...s2].filter((day) => day.boundary_role !== null),
      '`pattern_day_split_has_a_role` ties the two columns together; neither is set here',
    ).toEqual([])

    // The detector, fed a real violation: the same scan over a pattern that DOES hold a
    // split day must find it, or «no split days» is a query that finds nothing by construction.
    const witness = await seedPatternFixture({
      n: 8,
      code: 'B9-SPLIT-WITNESS',
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
      days: [
        {
          date: MAY_FIRST,
          day_kind: 'work',
          seconds: 6 * HOUR,
          shift_type_id: world.shifts.morningId,
          boundary_split: true,
          boundary_role: 'incoming',
        },
      ],
    })
    expect(
      await splitDays([guards.s1PatternId, guards.s2PatternId, witness.id]),
      'a generated half-day is findable by this exact query — the guard crews simply have none',
    ).toEqual([MAY_FIRST])
  })

  it('reports the month R-2’s dialog shows before it closes', async () => {
    const guards = await generateGuards(agent, world)

    expect(guards.summary.cycle_id, 'the summary names the cycle it came from').toBe(world.cycleId)
    expect(guards.summary.patterns, 'one pattern per crew offset').toHaveLength(2)

    const s1 = guards.summary.patterns.find((pattern) => pattern.crew_offset === 0)
    const s2 = guards.summary.patterns.find((pattern) => pattern.crew_offset === 7)

    expect(s1?.code).toBe('S1')
    expect(s1?.work_days, 'sixteen days on the gate').toBe(S1_WORK_DATES.length)
    expect(s1?.rest_days, 'and fifteen off').toBe(MAY_DAYS - S1_WORK_DATES.length)
    expect(s1?.boundary_split_days, 'no handover, no half-days').toBe(0)
    expect(s1?.total_seconds, '16 × 16 h = 256 h').toBe(S1_SECONDS)
    expect(
      s1?.months,
      'one month, and المطلوب equals `roster_hours` because nothing here is a public holiday',
    ).toEqual([{ period: MAY, required_seconds: S1_SECONDS, roster_seconds: S1_SECONDS }])

    expect(s2?.code).toBe('S2')
    expect(s2?.work_days).toBe(S2_WORK_DATES.length)
    expect(s2?.rest_days).toBe(MAY_DAYS - S2_WORK_DATES.length)
    expect(s2?.boundary_split_days).toBe(0)
    expect(s2?.total_seconds, '15 × 16 h = 240 h').toBe(S2_SECONDS)
    expect(s2?.months).toEqual([
      { period: MAY, required_seconds: S2_SECONDS, roster_seconds: S2_SECONDS },
    ])
  })

  it('lists both guard crews and both monthly patterns for one May at Golden', async () => {
    const guards = await generateGuards(agent, world)
    const patterns = await patternsAtGolden(agent, world.org.siteId)

    expect(
      [...patterns.keys()].toSorted(),
      'R-3 scoped to Golden and to May: two generated guard crews, two authored monthly ' +
        'patterns, and the comparison pattern beside them',
    ).toEqual(['K', 'M', 'M-PH', 'S1', 'S2'])

    expect(patterns.get('S1')?.id).toBe(guards.s1PatternId)
    expect(patterns.get('S1')?.period_seconds, 'S1’s own May total: 256 h').toBe(S1_SECONDS)
    expect(patterns.get('S2')?.period_seconds, 'S2’s: 240 h').toBe(S2_SECONDS)
    expect(patterns.get('M')?.period_seconds, 'M’s: 168 h').toBe(M_SECONDS)
    expect(patterns.get('K')?.period_seconds, 'K’s: 324 h').toBe(K_SECONDS)

    expect(patterns.get('S1')?.work_days).toBe(S1_WORK_DATES.length)
    expect(patterns.get('S2')?.work_days).toBe(S2_WORK_DATES.length)
    expect(patterns.get('M')?.work_days).toBe(M_WORK_DAYS)
    expect(patterns.get('K')?.work_days).toBe(K_WORK_DAYS)
    expect(patterns.get('K')?.rest_days, 'K rests four days and no more').toBe(
      MAY_DAYS - K_WORK_DAYS,
    )

    expect(
      patterns.get('S1')?.authored,
      'the guard crews came out of a cycle, so their days are read-only (409 GeneratedPattern)',
    ).toBe(false)
    expect(patterns.get('S1')?.generated_from_cycle_id).toBe(world.cycleId)
    expect(patterns.get('S1')?.crew_offset).toBe(0)
    expect(patterns.get('S2')?.crew_offset, 'one cycle, two offsets, two patterns').toBe(7)
    expect(
      patterns.get('M')?.authored,
      'while M and K were transcribed from the sheet — B9 does not depend on the generator ' +
        'to know what a monthly staffer’s May was',
    ).toBe(true)
    expect(patterns.get('K')?.authored).toBe(true)
  })
})

describe('case B9 · the same May through the projections', () => {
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

  it('answers 256 h for S1 and 240 h for S2, for guards live all month', async () => {
    await generateGuards(agent, world)

    const s1Required = await requiredHours(agent, world.s1ContractId)
    const s1Roster = await rosterHours(agent, world.s1ContractId)
    const s2Required = await requiredHours(agent, world.s2ContractId)
    const s2Roster = await rosterHours(agent, world.s2ContractId)

    expect(s1Required.face, 'the payroll face, the default and the one payroll reads').toBe('payroll')
    expect(
      s1Required.employed_days,
      'live all thirty-one days, so nothing here is a proration',
    ).toBe(MAY_DAYS)
    expect(s2Required.employed_days).toBe(MAY_DAYS)

    expect(s1Required.required.seconds, 'S1: sixteen days at sixteen hours = 256 h').toBe(S1_SECONDS)
    expect(
      s1Roster.roster.seconds,
      'and the same 256 h rostered — Golden marks no public holiday, so the two quantities ' +
        'have nothing to differ about',
    ).toBe(S1_SECONDS)
    expect(s2Required.required.seconds, 'S2: fifteen days at sixteen hours = 240 h').toBe(S2_SECONDS)
    expect(s2Roster.roster.seconds).toBe(S2_SECONDS)

    // 256 h is not 240 h plus a concession, and it is not 240 h plus a reduction that
    // happened to cancel. FR-ROS-4's subtraction is a different quantity and it is zero here.
    expect(
      s1Required.absence_reduction.seconds,
      'nobody is absent — the sixteen days are asked for in full',
    ).toBe(0)
    expect(
      s1Required.absence_source,
      'and the honest no-op says its own name instead of returning a silent zero',
    ).toBe('NoAbsences')

    expect(
      s1Required.required.seconds - s2Required.required.seconds,
      'the two crews differ by exactly one guard shift: sixteen days against fifteen, one ' +
        'cycle read half a rotation apart',
    ).toBe(GUARD_DAY_SECONDS)
    expect(
      s1Required.required.seconds + s2Required.required.seconds,
      'and together they are thirty-one days of a gate that is never unmanned',
    ).toBe(MAY_DAYS * GUARD_DAY_SECONDS)
  })

  it('traces both crews day by day, with no day claimed by both and none by neither', async () => {
    await generateGuards(agent, world)

    const s1 = await requiredHours(agent, world.s1ContractId)
    const s2 = await requiredHours(agent, world.s2ContractId)

    expect(
      s1.breakdown.map((entry) => entry.date),
      'one entry per employed date, in order — R-7 renders this through <WhyThisNumber>',
    ).toEqual(datesOf(MAY))
    expect(s2.breakdown.map((entry) => entry.date)).toEqual(datesOf(MAY))

    expect(
      partitionOfMay(demandedDates(s1), demandedDates(s2)),
      'read back through the projections the month is still partitioned — the walk over ' +
        'pattern_day did not lose a day or hand one to two men',
    ).toEqual({ doubled: [], uncovered: [] })
    expect(demandedDates(s1), 'and it is S1’s own sixteen days that come back').toEqual([
      ...S1_WORK_DATES,
    ])

    for (const entry of s1.breakdown.filter((row) => row.day_kind === 'work')) {
      expect(entry.required_seconds, `${entry.date} demands a whole sixteen-hour shift`).toBe(
        GUARD_DAY_SECONDS,
      )
      expect(
        entry.roster_seconds,
        `${entry.date} contributes the same to both quantities — only a holiday parts them`,
      ).toBe(GUARD_DAY_SECONDS)
      expect(entry.source, `${entry.date} came from the covering segment, not from an override`).toBe(
        'segment',
      )
      expect(entry.pattern_code).toBe('S1')
      expect(
        entry.boundary_split,
        `${entry.date} is a whole shift; the guard shift has no handover to split at`,
      ).toBe(false)
    }
  })

  it('owes 168 h for Golden’s M and rosters the same 168 h, its Eid days being plain rest', async () => {
    const required = await requiredHours(agent, world.mContractId)
    const roster = await rosterHours(agent, world.mContractId)

    expect(required.required.seconds, '21 × 8 h = 168 h').toBe(M_SECONDS)
    expect(
      roster.roster.seconds,
      'and 168 h rostered. Golden marks the Eid block as blank rest, so nothing ever left ' +
        'المطلوب — case B7’s second convention, stated as an arithmetic',
    ).toBe(M_SECONDS)
    expect(
      roster.roster.seconds - required.required.seconds,
      'the gap PRD-INV-22 exists to keep visible is ZERO here, and that is the finding',
    ).toBe(0)

    const eid = required.breakdown.filter((entry) =>
      MAY_PH_BLOCK.includes(entry.date as (typeof MAY_PH_BLOCK)[number]),
    )
    expect(eid.map((entry) => entry.date), 'all six Eid dates are traced').toEqual([...MAY_PH_BLOCK])
    for (const entry of eid) {
      expect(
        entry.day_kind,
        `${entry.date} is REST at Golden and never public_holiday — the same date is PH at ` +
          'Maint and Cementra, and that disagreement is data, not a defect (B7)',
      ).toBe('rest')
      expect(entry.required_seconds, `${entry.date} demands nothing`).toBe(0)
      expect(
        entry.roster_seconds,
        `${entry.date} rosters nothing either: a rest day is zero in BOTH quantities, ` +
          'which a public holiday is not',
      ).toBe(0)
    }

    // The control, and the only reason the equality above means anything. The identical
    // eight-hour shape under Maint's convention owes the SAME 168 h and rosters strictly
    // more — so a walk that had collapsed the two quantities cannot satisfy both patterns.
    const controlRequired = await requiredHours(agent, world.controlContractId)
    const controlRoster = await rosterHours(agent, world.controlContractId)

    expect(
      controlRequired.required.seconds,
      'marking the block PH takes nothing further from المطلوب: both conventions owe 168 h',
    ).toBe(M_SECONDS)
    expect(
      controlRoster.roster.seconds,
      'but `roster_hours` counts the days the pattern demanded, and PH days are among them — ' +
        'the size of that gap is b7-ph-marking-conventions.spec.ts’s to state, its EXISTENCE ' +
        'is what makes «equal at Golden» a fact about Golden',
    ).toBeGreaterThan(M_SECONDS)
    expect(
      controlRoster.roster.seconds,
      'and it is exactly the sum over the same authored days, computed by the corpus helper',
    ).toBe(rosterSecondsOf(maintConventionM(world.shifts.officeId)))
    expect(
      controlRequired.breakdown.filter((entry) => entry.day_kind === 'public_holiday').length,
      'five of the six Eid dates converted; Friday the 29th was resting and stayed rest (PD-66)',
    ).toBe(5)
  })

  it('owes 324 h for Golden’s K, resting on four days no weekday rule would pick', async () => {
    const required = await requiredHours(agent, world.kContractId)
    const roster = await rosterHours(agent, world.kContractId)

    expect(required.required.seconds, '27 × 12 h = 324 h').toBe(K_SECONDS)
    expect(roster.roster.seconds, 'and 324 h rostered — no PH anywhere in Golden’s May').toBe(
      K_SECONDS,
    )
    expect(required.employed_days).toBe(MAY_DAYS)

    expect(
      required.breakdown.filter((entry) => entry.day_kind === 'rest').map((entry) => entry.date),
      'rest on 1, 8, 27 and 29, asserted by date — the set is irregular and any rule fitted ' +
        'to it is a rule that will be wrong next month',
    ).toEqual([...K_REST_DATES])
    expect(
      K_WORKED_FRIDAYS.map(
        (date) => required.breakdown.find((entry) => entry.date === date)?.required_seconds,
      ),
      'Fridays 15 and 22 are worked at twelve hours each: K is a daily, not a weekday pattern',
    ).toEqual([12 * HOUR, 12 * HOUR])
    expect(
      required.breakdown.filter((entry) => entry.required_seconds > 0),
      'twenty-seven worked days and four holes',
    ).toHaveLength(K_WORK_DAYS)
  })

  it('demands 88 h more of a guard than of a monthly staffer in the same May', async () => {
    await generateGuards(agent, world)

    const guard = await requiredHours(agent, world.s1ContractId)
    const monthly = await requiredHours(agent, world.mContractId)

    expect(guard.period, 'one month').toBe(MAY)
    expect(monthly.period).toBe(MAY)
    expect(guard.employed_days, 'one calendar, both live for all of it').toBe(MAY_DAYS)
    expect(monthly.employed_days).toBe(MAY_DAYS)

    expect(
      guard.required.seconds - monthly.required.seconds,
      '256 h against 168 h at one client in one May — 88 hours, 52 % more than the monthly ' +
        'staffer is asked for. «إتمام النمط», paid full salary at pattern completion, is a ' +
        'pay model built on precisely that gap (phase 5); a system that read 256 h as 168 h ' +
        'plus overtime, or as 168 h rounded, would be a third of a guard’s month wrong every month',
    ).toBe(GUARD_OVER_MONTHLY_SECONDS)
    expect(
      guard.required.seconds,
      'and the guard’s number is not the staffer’s scaled by anything — it is sixteen days ' +
        'of a sixteen-hour shift, counted',
    ).toBe(S1_WORK_DATES.length * GUARD_DAY_SECONDS)
  })
})
