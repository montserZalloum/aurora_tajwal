import type { RosterHoursResponse, VarianceRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  daysInMonth,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedDeclarationFixture,
  seedOrgFixture,
  seedPatternFixture,
  weekdayMonth,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 row `gates/p2/roster-variance-hours.spec.ts`:
 *
 *   "heads and seconds per department/period as specified; the response has no `priced`
 *    field (phase 7 adds it)"
 *
 * ## What the variance is, and what it is not
 *
 * `BR-24`, spec §2.7. Maint's client declares **24 of 39** workers on `"12*2"` while
 * payroll computes all 39 as monthly 8 h + 1.25 OT, and BOTH ARE CORRECT: one is a coverage
 * commitment the client bought, the other is the employment agreement the men are paid
 * under. This is a MAPPING WITH AN INTENTIONAL GAP, not a reconciliation — «the gap is the
 * margin» — and a screen that presents it as a discrepancy to be closed is a screen that
 * will get somebody to close it. `cases/b/b6-client-roster-translation.spec.ts` owns the
 * corpus's own 24-vs-39; this row owns the six numbers and the shape they arrive in.
 *
 * ## The declared-seconds formula, so the number can be checked rather than believed
 *
 *   declared_seconds = declared_headcount × hours_from_the_duty_string × 3600 × days_in_period
 *
 * (spec §2.7, «heads × duty × days»). A duty string is `<hours>*<shifts>`: `"12*2"` is a
 * twelve-hour post covered by two shifts, so **a head's own day is twelve hours, not
 * twenty-four** — the shift count says how the post is covered, never how long one man
 * stands. Reading the `2` as a multiplier turns التعبئة's 8,481,600 s into 15,177,600 s and
 * doubles the margin phase 7 will print off it.
 *
 * ## The population, and why every one of the six numbers is computed
 *
 * Three departments at one site of one client, in May 2026 — 31 days, 2026-05-01 a Friday:
 *
 *   **التعبئة** — declares 7 heads on TWO codes (5 on `"12*2"`, 2 on `"8*1"`, the second
 *   mapped to no internal pattern at all) and employs FOUR contracts across FIVE segments
 *   on TWO patterns, one of those segments opening on the 16th.
 *   **الحراسة** — declares 4 heads on `"6*1"`, mapped to a real pattern, and employs
 *   nobody. The most interesting row on the report.
 *   **الصيانة** — employs 2 contracts and was never declared at all. The gap runs both
 *   ways, so the sign does too.
 *
 * Nothing here is a constant an implementation could hard-code and nothing is a multiple of
 * a single input: the head counts differ per department, the patterns differ per contract,
 * and two of the six figures come out of a walk over dated segments.
 *
 * Two deliberate traps, each of which a plausible implementation falls into:
 *
 *   **`employed_heads` is 4 while التعبئة holds 5 segments.** A man who moved between two
 *   rosters mid-month is one man; a `count(*)` over `pattern_assignment` answers 5.
 *   **`roster_seconds` is `roster_hours`, never المطلوب.** The corpus's May public-holiday
 *   block falls inside both patterns, so the two walks part company: 2,880,000 s against
 *   2,318,400 s over the same four contracts. An implementation that summed المطلوب is
 *   156 h short and understates exactly what phase 7 is going to price (PRD-INV-22).
 *
 * And a third, structural one: `roster_seconds` for الحراسة is **zero** although its
 * declared code maps to a live 6-hour pattern worth 156 h. The seconds come from the
 * projections of the contracts EMPLOYED there, never from the pattern the client's code was
 * mapped onto — the mapping records what the client meant, not what we staffed.
 *
 * ## The `priced` column is phase 7's
 *
 * Spec §8: «heads and hours now; pricing and the coverage report in phase 7 — price lists
 * and rates are phase 7's read model». So the assertion is on `Object.keys`, not on a value
 * being null: an empty `priced` arriving here would be read as ZERO MARGIN by the first
 * report that touched it, and R-10 shows that column disabled with a phase-7 hint rather
 * than showing it blank. The scan below walks the WHOLE response for the word and carries
 * its own positive control, because a detector nobody has fed a violation is a detector that
 * passes forever the day it breaks.
 *
 * Red until **P2-T08**: no rostering controller is registered, so `GET /api/roster-variance`
 * answers 404. Two cases here also read `GET /api/roster-hours`, which is P2-T09's — they
 * cross-check the Σ the gate row defines against the projection it is a Σ of, and the golden
 * constants stand on their own beside them.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every number below is derived from the seeded day shapes and from the formula quoted
// above, and the first describe re-derives each of them from the fixture before an endpoint
// is called. None is read back from an implementation (CONVENTIONS §5).

/** May 2026: 31 days. Fridays 1·8·15·22·29; Saturdays 2·9·16·23·30; the PH block 25–30. */
const DAYS_IN_MAY = 31

const MONTH_START = '2026-05-01'
/** The first day of June — the exclusive end of May, `[from, to)` as everywhere else. */
const MONTH_END = '2026-06-01'

/** The day التعبئة's mover changes roster, and the day the fourth man's segment opens. */
const THE_SIXTEENTH = '2026-05-16'

/** Every contract here is live for the whole of May; only the SEGMENTS move. */
const HIRED_BEFORE_MAY = '2026-01-01'

// ---- the two rosters التعبئة runs, and the one الحراسة declared but never staffed

/** 12 h a day, Friday rest: 26 non-rest days × 12 h = 312 h. Five of them are PH. */
const P12_ROSTER_SECONDS = 1_123_200
/** 21 work days × 12 h = 252 h. The five PH days leave المطلوب and stay in roster_hours. */
const P12_REQUIRED_SECONDS = 907_200

/** 8 h a day, Friday and Saturday rest: 21 non-rest days × 8 h = 168 h. Four are PH. */
const P8_ROSTER_SECONDS = 604_800
/** 17 work days × 8 h = 136 h. */
const P8_REQUIRED_SECONDS = 489_600

/** 6 h a day, Friday rest = 156 h. Mapped from the client's `"6*1"` and assigned to NOBODY. */
const P6_ROSTER_SECONDS = 561_600

// ---- التعبئة's four contracts, one at a time, over May

/** The mover: 12 h on days 1–15 (12 non-rest × 12 h = 144 h) + 8 h on 16–31 (11 × 8 h = 88 h). */
const MOVER_ROSTER_SECONDS = 835_200
/** Days 16–31 on the 8-hour roster = 88 h. Days 1–15 are covered by NO segment and are nothing. */
const LATE_SEGMENT_ROSTER_SECONDS = 316_800

// ---- التعبئة, the six numbers

/** 5 declared on `"12*2"` + 2 declared on the unmapped `"8*1"`. */
const PACKING_DECLARED_HEADS = 7
/** Four contracts. FIVE segments — the mover holds two of them, and he is one man. */
const PACKING_EMPLOYED_HEADS = 4
/** (5 × 12 + 2 × 8) h × 3600 s × 31 d = 76 × 111,600. */
const PACKING_DECLARED_SECONDS = 8_481_600
/** 312 + 168 + 232 + 88 = 800 h: Σ of the four contracts' `roster_hours`. */
const PACKING_ROSTER_SECONDS = 2_880_000
/** المطلوب over the same four contracts — the wrong quantity, and 156 h smaller. */
const PACKING_REQUIRED_SECONDS = 2_318_400
const PACKING_HEAD_GAP = 3
const PACKING_SECONDS_GAP = 5_601_600

/** The difference the public-holiday block makes: 561,600 s = 156 h. */
const PH_DIFFERENCE_SECONDS = 561_600

/** Reading `"12*2"` as a 24-hour day. Named so a red run says which mistake was made. */
const PACKING_DECLARED_SECONDS_IF_SHIFTS_MULTIPLIED = 15_177_600

/** Every contract credited with its pattern's whole month — the answer a walk blind to the
 *  segments returns: 1,123,200 + 604,800 + (1,123,200 + 604,800) + 604,800. */
const PACKING_ROSTER_SECONDS_IF_SEGMENTS_IGNORED = 4_060_800

// ---- الحراسة: bought and never staffed

const GUARD_DECLARED_HEADS = 4
/** 4 heads × 6 h × 3600 s × 31 d = 24 × 111,600. */
const GUARD_DECLARED_SECONDS = 2_678_400
const GUARD_HEAD_GAP = 4

// ---- الصيانة: staffed and never declared

const MAINT_EMPLOYED_HEADS = 2
/** Two men on the 8-hour roster all month: 2 × 168 h. */
const MAINT_ROSTER_SECONDS = 1_209_600
/** Declared minus employed. Negative, because the gap runs both ways and the sign says which. */
const MAINT_HEAD_GAP = -2
const MAINT_SECONDS_GAP = -1_209_600

/** Three departments have something to say about May; «الغسيل» has neither side. */
const DEPARTMENTS_WITH_A_VARIANCE = 3

/** The client's own codes and duty strings (spec §2.7; `dutyString` in the contracts). */
const DECLARED_12x2 = 'D12'
const DECLARED_8x1_UNMAPPED = 'NX'
const DECLARED_6x1 = 'G6'

/** Departments, by the name R-10 prints. `التعبئة` is the org fixture's own open department. */
const PACKING_NAME = 'التعبئة'
const GUARD_NAME = 'الحراسة'
const MAINT_NAME = 'الصيانة'

/**
 * `VarianceRow`, field for field, from `packages/contracts/src/rostering/declaration.ts`.
 *
 * Asserted as an EXACT set rather than «contains»: the field that must not be here is
 * `priced`, and a subset assertion is precisely the assertion that would not notice it.
 */
const VARIANCE_ROW_KEYS = [
  'department_id',
  'department_name_ar',
  'site_id',
  'site_name_ar',
  'period',
  'declared_heads',
  'employed_heads',
  'declared_seconds',
  'roster_seconds',
  'head_gap',
  'seconds_gap',
  'unmapped_codes',
] as const

/** Phase 7's, and phase 7's alone (`B-4`, third meeting §4.5). */
const PHASE_SEVEN_FIELD = 'priced'

// ----------------------------------------------------------------------- the world

type World = {
  packingDepartmentId: string
  guardDepartmentId: string
  maintDepartmentId: string
  /** التعبئة's four, in the order the header describes them; `[2]` is the mover. */
  packingContractIds: readonly string[]
  /** الصيانة's two. */
  maintContractIds: readonly string[]
}

/** 12 h every day but Friday, with the corpus's May block laid over it. */
function twelveHourRoster(): DaySpec[] {
  return weekdayMonth(MAY, { hours: 12, restWeekdays: [5], publicHolidays: MAY_PH_BLOCK })
}

/** 8 h every day but Friday and Saturday. 29 and 30 May stay REST: a holiday converts work only. */
function eightHourRoster(): DaySpec[] {
  return weekdayMonth(MAY, { hours: 8, restWeekdays: [5, 6], publicHolidays: MAY_PH_BLOCK })
}

/** الحراسة's declared roster, which exists and which nobody stands. */
function sixHourRoster(): DaySpec[] {
  return weekdayMonth(MAY, { hours: 6, restWeekdays: [5], publicHolidays: MAY_PH_BLOCK })
}

/**
 * A department, written the way `seedOrgFixture` writes its two.
 *
 * No fixture builder makes a THIRD department, and the variance is reported per department:
 * a spec that cannot put a declaration in one department and a crew in another cannot state
 * the gate row's claim at all. `legal_entity_id` is left to the column's own
 * `default_legal_entity_id()` default, as migration 0101 intends.
 */
async function seedDepartment(
  n: number,
  siteId: string,
  code: string,
  nameAr: string,
): Promise<string> {
  const id = fixtureId('DEPTV', n)
  await ownerPool().query(
    `INSERT INTO department (id, site_id, series_id, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, $4, $5::date, 'fixture')
     ON CONFLICT DO NOTHING`,
    [id, siteId, code, nameAr, HIRED_BEFORE_MAY],
  )
  return id
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const guardDepartmentId = await seedDepartment(1, org.siteId, 'DEP-VAR-B', GUARD_NAME)
  const maintDepartmentId = await seedDepartment(2, org.siteId, 'DEP-VAR-C', MAINT_NAME)

  const twelve = await seedPatternFixture({
    n: 1,
    code: 'ROS-12',
    nameAr: 'اثنتا عشرة ساعة — راحة الجمعة',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: twelveHourRoster(),
  })
  const eight = await seedPatternFixture({
    n: 2,
    code: 'ROS-8',
    nameAr: 'ثماني ساعات — راحة الجمعة والسبت',
    siteId: org.siteId,
    // SITE-WIDE (PD-503): التعبئة and الصيانة both work it, and a department pattern may
    // serve only its own department (the 0311 assignment guard).
    departmentId: null,
    days: eightHourRoster(),
  })
  // Scoped to الحراسة, mapped from the client's `"6*1"`, assigned to nobody. Its 156 h must
  // appear in no row's `roster_seconds`.
  const six = await seedPatternFixture({
    n: 3,
    code: 'ROS-6',
    nameAr: 'ست ساعات — نوبة حراسة',
    siteId: org.siteId,
    departmentId: guardDepartmentId,
    days: sixHourRoster(),
  })

  const packing = { siteId: org.siteId, departmentId: org.openDepartmentId }
  const maint = { siteId: org.siteId, departmentId: maintDepartmentId }

  const wholeMonthTwelve = await seedContractFixture({
    n: 1,
    ...packing,
    effectiveFrom: HIRED_BEFORE_MAY,
  })
  const wholeMonthEight = await seedContractFixture({
    n: 2,
    ...packing,
    effectiveFrom: HIRED_BEFORE_MAY,
  })
  const mover = await seedContractFixture({ n: 3, ...packing, effectiveFrom: HIRED_BEFORE_MAY })
  const lateSegment = await seedContractFixture({
    n: 4,
    ...packing,
    effectiveFrom: HIRED_BEFORE_MAY,
  })
  const maintOne = await seedContractFixture({ n: 5, ...maint, effectiveFrom: HIRED_BEFORE_MAY })
  const maintTwo = await seedContractFixture({ n: 6, ...maint, effectiveFrom: HIRED_BEFORE_MAY })

  await seedAssignmentFixture({
    n: 1,
    employmentContractId: wholeMonthTwelve.id,
    rosterPatternId: twelve.id,
    validFrom: MONTH_START,
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: wholeMonthEight.id,
    rosterPatternId: eight.id,
    validFrom: MONTH_START,
  })
  // «قلب الروستر» in the small: one contract, two segments meeting at the 16th, half-open.
  await seedAssignmentFixture({
    n: 3,
    employmentContractId: mover.id,
    rosterPatternId: twelve.id,
    validFrom: MONTH_START,
    validTo: THE_SIXTEENTH,
  })
  await seedAssignmentFixture({
    n: 4,
    employmentContractId: mover.id,
    rosterPatternId: eight.id,
    validFrom: THE_SIXTEENTH,
  })
  // Live all month, rostered from the 16th. The first fifteen days are covered by no segment
  // at all, so they are worth nothing — not 8 h each.
  await seedAssignmentFixture({
    n: 5,
    employmentContractId: lateSegment.id,
    rosterPatternId: eight.id,
    validFrom: THE_SIXTEENTH,
  })
  // الصيانة's two, on the SAME site-wide 8-hour pattern التعبئة works: the grouping is by the
  // CONTRACT's department and never by the pattern's scope, and sharing the pattern is what
  // says so.
  await seedAssignmentFixture({
    n: 6,
    employmentContractId: maintOne.id,
    rosterPatternId: eight.id,
    validFrom: MONTH_START,
  })
  await seedAssignmentFixture({
    n: 7,
    employmentContractId: maintTwo.id,
    rosterPatternId: eight.id,
    validFrom: MONTH_START,
  })

  await seedDeclarationFixture({
    n: 1,
    commercialContractId: org.commercialContractId,
    departmentId: org.openDepartmentId,
    period: MAY,
    rows: [
      {
        declaredShiftCode: DECLARED_12x2,
        dutyString: '12*2',
        declaredHeadcount: 5,
        mappedPatternId: twelve.id,
      },
      // No mapping. The client bought two of these and we hold no internal pattern that
      // means the same thing — which is the reason a human is on this screen at all.
      {
        declaredShiftCode: DECLARED_8x1_UNMAPPED,
        dutyString: '8*1',
        declaredHeadcount: 2,
        mappedPatternId: null,
      },
    ],
  })
  await seedDeclarationFixture({
    n: 2,
    commercialContractId: org.commercialContractId,
    departmentId: guardDepartmentId,
    period: MAY,
    rows: [
      {
        declaredShiftCode: DECLARED_6x1,
        dutyString: '6*1',
        declaredHeadcount: 4,
        mappedPatternId: six.id,
      },
    ],
  })

  return {
    packingDepartmentId: org.openDepartmentId,
    guardDepartmentId,
    maintDepartmentId,
    packingContractIds: [wholeMonthTwelve.id, wholeMonthEight.id, mover.id, lateSegment.id],
    maintContractIds: [maintOne.id, maintTwo.id],
  }
}

/** One of the four التعبئة contracts by position, so a red run names the man and not an index. */
function packingContract(world: World, position: 0 | 1 | 2 | 3): string {
  const contractId = world.packingContractIds[position]
  if (contractId === undefined) throw new Error(`the world lost its التعبئة contract ${position}`)
  return contractId
}

/** Segments overlapping May for one department — the number `employed_heads` must NOT be. */
async function segmentsInMay(departmentId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM pattern_assignment
      WHERE department_id = $1
        AND valid_from < $2::date
        AND (valid_to IS NULL OR valid_to > $3::date)`,
    [departmentId, MONTH_END, MONTH_START],
  )
  return Number(rows[0]?.count ?? '0')
}

// ------------------------------------------------------------------- the endpoint

type VarianceList = {
  rows: VarianceRow[]
  total_row_count: number
  totals: Record<string, unknown>
}

async function variance(
  agent: Agent,
  query: Record<string, string | number>,
): Promise<VarianceList> {
  const response = await agent.get('/api/roster-variance').query({ period: MAY, ...query })
  expect(response.status, response.text).toBe(200)
  const body = response.body as VarianceList
  expect(
    Object.keys(body),
    'every list response is { rows, total_row_count, totals } — the count is part of the ' +
      'answer, not a footer the screen adds up from the page it happens to hold (INV-9)',
  ).toEqual(expect.arrayContaining(['rows', 'total_row_count', 'totals']))
  return body
}

function rowFor(list: VarianceList, departmentId: string): VarianceRow {
  const row = list.rows.find((candidate) => candidate.department_id === departmentId)
  if (!row) {
    throw new Error(
      `no variance row for department ${departmentId} — the list held ` +
        `[${list.rows.map((candidate) => candidate.department_id).join(', ')}]`,
    )
  }
  return row
}

async function rosterSecondsOfContract(agent: Agent, contractId: string): Promise<number> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[] }
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row.roster.seconds
}

/**
 * Every key in a JSON document, however deep — objects, arrays and the objects inside them.
 *
 * «No `priced` field anywhere in it» is a claim about the whole response, and a check that
 * looked only at the top level of a row would miss `totals.priced` as readily as it would
 * miss one nested in a row. The POSITIVE CONTROL below feeds it both.
 */
function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep)
  if (value !== null && typeof value === 'object') {
    const found: string[] = []
    for (const [key, nested] of Object.entries(value)) {
      found.push(key, ...keysDeep(nested))
    }
    return found
  }
  return []
}

// --------------------------------------------------------------------- the specs

describe('phase-2 gate · the world the variance is measured over', () => {
  // The premise, asserted from the fixture and from the database before any endpoint is
  // called. If the two rosters did not part company with المطلوب, or if التعبئة did not hold
  // more segments than contracts, half the assertions below would be satisfiable by the
  // wrong implementation and nobody would learn anything from their being green.

  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('runs two rosters whose roster_hours and المطلوب are 156 h apart', () => {
    const twelve = twelveHourRoster()
    const eight = eightHourRoster()

    expect(rosterSecondsOf(twelve), '26 non-rest days × 12 h = 312 h').toBe(P12_ROSTER_SECONDS)
    expect(
      requiredSecondsOf(twelve),
      'five of those days are the corpus PH block and demand nothing of the employee',
    ).toBe(P12_REQUIRED_SECONDS)
    expect(rosterSecondsOf(eight), '21 non-rest days × 8 h = 168 h').toBe(P8_ROSTER_SECONDS)
    expect(requiredSecondsOf(eight), '17 work days × 8 h = 136 h').toBe(P8_REQUIRED_SECONDS)
    expect(rosterSecondsOf(sixHourRoster()), 'الحراسة declared a roster worth 156 h').toBe(
      P6_ROSTER_SECONDS,
    )

    expect(
      PACKING_ROSTER_SECONDS - PACKING_REQUIRED_SECONDS,
      'the two walks over التعبئة’s four contracts are 156 h apart, so a variance that ' +
        'summed المطلوب cannot answer 2,880,000 by accident (PRD-INV-22)',
    ).toBe(PH_DIFFERENCE_SECONDS)

    // 2026-05-29 is a Friday and 2026-05-30 a Saturday, so PD-66 keeps them rest in the
    // 8-hour roster: the two patterns hold five and four PH days, not six each.
    expect(
      twelve.filter((day) => day.day_kind === 'public_holiday').length,
      'a holiday converts a WORK day only — Friday 2026-05-29 stays rest',
    ).toBe(5)
    expect(eight.filter((day) => day.day_kind === 'public_holiday').length).toBe(4)
    expect(daysInMonth(MAY), 'the multiplier in «heads × duty × days»').toBe(DAYS_IN_MAY)
  })

  it('files five segments against four contracts in التعبئة', async () => {
    const { rows } = await ownerPool().query<{ contracts: string }>(
      `SELECT count(DISTINCT employment_contract_id)::text AS contracts
         FROM pattern_assignment
        WHERE department_id = $1
          AND valid_from < $2::date
          AND (valid_to IS NULL OR valid_to > $3::date)`,
      [world.packingDepartmentId, MONTH_END, MONTH_START],
    )

    expect(
      await segmentsInMay(world.packingDepartmentId),
      'the mover holds two — a count over segments answers five, and five is not a head count',
    ).toBe(5)
    expect(Number(rows[0]?.contracts ?? '0'), 'and four men hold those five').toBe(
      PACKING_EMPLOYED_HEADS,
    )
    expect(
      await segmentsInMay(world.guardDepartmentId),
      'الحراسة has none at all, which is the row this gate is most interested in',
    ).toBe(0)
  })

  it('declares seven heads on two codes, one of which maps to no internal pattern', async () => {
    // Ordered by code, so `D12` precedes `NX`.
    const { rows } = await ownerPool().query<{
      declared_shift_code: string
      declared_headcount: number
      duty_string: string | null
      mapped: boolean
    }>(
      `SELECT declared_shift_code, declared_headcount, duty_string,
              (mapped_pattern_id IS NOT NULL) AS mapped
         FROM client_roster_declaration
        WHERE department_id = $1 AND period = $2
        ORDER BY declared_shift_code`,
      [world.packingDepartmentId, MAY],
    )

    expect(
      rows.map((row) => [
        row.declared_shift_code,
        row.declared_headcount,
        row.duty_string,
        row.mapped,
      ]),
      'the client bought five twelve-hour heads and two eight-hour heads we cannot name',
    ).toEqual([
      [DECLARED_12x2, 5, '12*2', true],
      [DECLARED_8x1_UNMAPPED, 2, '8*1', false],
    ])
    expect(
      rows.reduce((total, row) => total + row.declared_headcount, 0),
      'seven — and a variance that reported only the mapped code would say five',
    ).toBe(PACKING_DECLARED_HEADS)
  })
})

describe('phase-2 gate · التعبئة, May 2026 — the six numbers', () => {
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
    // Per TEST: `test/setup.ts` truncates in a `beforeEach` and takes the `user_account` row
    // `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('reports 7 declared against 4 employed, and what each side is worth in seconds', async () => {
    const list = await variance(agent, { department: world.packingDepartmentId })
    expect(list.total_row_count, 'one department was asked for and one row answers').toBe(1)
    const row = rowFor(list, world.packingDepartmentId)

    expect(row.period, 'the row states the period it is about').toBe(MAY)
    expect(row.department_name_ar, 'R-10 prints the department, not its id').toBe(PACKING_NAME)

    expect(
      row.declared_heads,
      'five on «12*2» plus two on the code that maps to nothing — dropping the unmapped ' +
        'code would understate what the client bought',
    ).toBe(PACKING_DECLARED_HEADS)
    expect(row.employed_heads, 'four contracts hold a segment covering a day of May').toBe(
      PACKING_EMPLOYED_HEADS,
    )
    expect(
      row.declared_seconds,
      '(5 × 12 + 2 × 8) h × 3600 × 31 d — the shift count in «12*2» says how the post is ' +
        'covered, never how long one man stands',
    ).toBe(PACKING_DECLARED_SECONDS)
    expect(
      row.declared_seconds,
      'and reading that «2» as a multiplier on a head’s own day doubles the margin phase 7 prices',
    ).not.toBe(PACKING_DECLARED_SECONDS_IF_SHIFTS_MULTIPLIED)
    expect(
      row.roster_seconds,
      '312 + 168 + 232 + 88 h: Σ of the four contracts’ roster_hours over the segments that ' +
        'actually covered them',
    ).toBe(PACKING_ROSTER_SECONDS)
    expect(
      row.head_gap,
      'declared minus employed — the coverage commitment measured against the crew, and the ' +
        'direction «the gap is the margin» runs in',
    ).toBe(PACKING_HEAD_GAP)
    expect(
      row.seconds_gap,
      '8,481,600 − 2,880,000: the gap IS the margin (BR-24), not a discrepancy to be closed',
    ).toBe(PACKING_SECONDS_GAP)
  })

  it('counts the man who moved between two rosters mid-month once', async () => {
    // The trap: التعبئة holds five segments and four men. Both numbers are one query away
    // and only one of them is a head count.
    const segments = await segmentsInMay(world.packingDepartmentId)
    expect(segments, 'five segments cover a day of May in التعبئة').toBe(5)

    const row = rowFor(
      await variance(agent, { department: world.packingDepartmentId }),
      world.packingDepartmentId,
    )
    expect(
      row.employed_heads,
      'a man who moved between two rosters mid-month is ONE man; counting segments answers five',
    ).toBe(PACKING_EMPLOYED_HEADS)
    expect(row.employed_heads, 'the head count is not the segment count').not.toBe(segments)

    expect(
      await rosterSecondsOfContract(agent, packingContract(world, 2)),
      'his month is the sum of his two segments — 144 h on the twelve-hour roster and 88 h ' +
        'on the eight-hour one — counted once and in full',
    ).toBe(MOVER_ROSTER_SECONDS)
  })

  it('counts the contract whose segment opens on the 16th, and rosters only its half-month', async () => {
    // Employed for the whole of May and rostered for none of the first fifteen days: the head
    // belongs in `employed_heads` — a segment covers SOME day of the period — while the
    // seconds are only the eleven working days from the 16th.
    const row = rowFor(
      await variance(agent, { department: world.packingDepartmentId }),
      world.packingDepartmentId,
    )
    expect(row.employed_heads, 'a segment covering ANY day of the period is an employed head').toBe(
      PACKING_EMPLOYED_HEADS,
    )

    expect(
      await rosterSecondsOfContract(agent, packingContract(world, 3)),
      'days 1–15 are covered by no segment: they are worth nothing, not 8 h each',
    ).toBe(LATE_SEGMENT_ROSTER_SECONDS)
    expect(
      await rosterSecondsOfContract(agent, packingContract(world, 3)),
      'and he is not credited with the pattern’s whole month either',
    ).not.toBe(P8_ROSTER_SECONDS)
  })

  it('sums roster_hours over the employed contracts, never المطلوب', async () => {
    const row = rowFor(
      await variance(agent, { department: world.packingDepartmentId }),
      world.packingDepartmentId,
    )

    let sum = 0
    for (const contractId of world.packingContractIds) {
      sum += await rosterSecondsOfContract(agent, contractId)
    }
    expect(
      sum,
      'the gate row defines roster_seconds as Σ of THESE contracts’ roster_hours projections',
    ).toBe(PACKING_ROSTER_SECONDS)
    expect(row.roster_seconds, 'and the variance reports that same Σ').toBe(sum)

    expect(
      row.roster_seconds,
      'المطلوب over the same four contracts is 2,318,400 s — 156 h short, because a public ' +
        'holiday demands nothing of the men and everything of the roster (PRD-INV-22)',
    ).not.toBe(PACKING_REQUIRED_SECONDS)
    expect(
      row.roster_seconds,
      'nor is it every contract credited with its pattern’s whole month, which is what a ' +
        'walk blind to the dated segments returns',
    ).not.toBe(PACKING_ROSTER_SECONDS_IF_SEGMENTS_IGNORED)
  })

  it('names the declared code that maps to no internal pattern', async () => {
    const row = rowFor(
      await variance(agent, { department: world.packingDepartmentId }),
      world.packingDepartmentId,
    )
    expect(
      row.unmapped_codes,
      'the code with no mapping is the reason a person is reading this screen (FR-ROS-8); a ' +
        'variance that silently dropped it would understate what the client bought',
    ).toEqual([DECLARED_8x1_UNMAPPED])
    expect(
      row.unmapped_codes,
      'and the mapped code is not among them — «unmapped» is a fact about the mapping, not a ' +
        'list of every code the file held',
    ).not.toContain(DECLARED_12x2)
    expect(
      row.declared_heads,
      'the unmapped two are still declared heads: they are counted AND named, never dropped',
    ).toBe(PACKING_DECLARED_HEADS)
  })
})

describe('phase-2 gate · the gap runs both ways', () => {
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

  it('keeps the department that declared four guards and employs none', async () => {
    // The most interesting row on the report, and the one an inner join deletes.
    const row = rowFor(await variance(agent, {}), world.guardDepartmentId)

    expect(row.department_name_ar).toBe(GUARD_NAME)
    expect(row.declared_heads, 'four guards were bought').toBe(GUARD_DECLARED_HEADS)
    expect(
      row.employed_heads,
      'and nobody stands there — a join that dropped this row would hide the whole finding',
    ).toBe(0)
    expect(row.declared_seconds, '4 heads × 6 h × 3600 × 31 d').toBe(GUARD_DECLARED_SECONDS)
    expect(
      row.roster_seconds,
      'no employed contract, therefore no projection and no seconds: the 156 h of the pattern ' +
        'the code was MAPPED to are what the client meant, never what we staffed',
    ).toBe(0)
    expect(row.roster_seconds, 'and certainly not the mapped pattern’s own month').not.toBe(
      P6_ROSTER_SECONDS,
    )
    expect(row.head_gap, 'four heads short').toBe(GUARD_HEAD_GAP)
    expect(row.seconds_gap, 'nothing was staffed, so the whole declaration is the gap').toBe(
      GUARD_DECLARED_SECONDS,
    )
    expect(row.unmapped_codes, '«6*1» maps to a real pattern, so nothing here is unmapped').toEqual(
      [],
    )
  })

  it('keeps the department that employs two men nobody declared', async () => {
    const row = rowFor(await variance(agent, {}), world.maintDepartmentId)

    expect(row.department_name_ar).toBe(MAINT_NAME)
    expect(row.declared_heads, 'the client declared nothing for الصيانة').toBe(0)
    expect(row.declared_seconds).toBe(0)
    expect(
      row.employed_heads,
      'two men are rostered there — and the row is grouped by the CONTRACT’s department, ' +
        'which is why they may share التعبئة’s own 8-hour pattern without joining its row',
    ).toBe(MAINT_EMPLOYED_HEADS)
    expect(row.roster_seconds, '2 × 168 h').toBe(MAINT_ROSTER_SECONDS)
    expect(row.head_gap, 'negative: the gap runs both ways and the sign is which way').toBe(
      MAINT_HEAD_GAP,
    )
    expect(row.seconds_gap, 'declared minus roster, and the client bought none of it').toBe(
      MAINT_SECONDS_GAP,
    )
    expect(
      world.maintContractIds.length,
      'both men are real contracts in this department, not one counted twice',
    ).toBe(MAINT_EMPLOYED_HEADS)
  })

  it('states the row count of the whole filtered set on every page (INV-9)', async () => {
    const whole = await variance(agent, {})
    expect(
      whole.rows.map((row) => row.department_id).toSorted(),
      'a row for every department with something on either side — and none for «الغسيل», ' +
        'which holds neither a declaration nor an employed head in May: six zeros is not a ' +
        'variance, and printing one buries the three rows that are',
    ).toEqual(
      [world.packingDepartmentId, world.guardDepartmentId, world.maintDepartmentId].toSorted(),
    )
    expect(whole.total_row_count).toBe(DEPARTMENTS_WITH_A_VARIANCE)
    expect(typeof whole.total_row_count, 'a number, not a string the footer has to parse').toBe(
      'number',
    )
    expect(whole.totals, 'the envelope carries server-computed totals (CONVENTIONS §4)').toBeTypeOf(
      'object',
    )

    for (const page of [
      { page: 1, rows: 1 },
      { page: 2, rows: 1 },
      { page: 3, rows: 1 },
      { page: 4, rows: 0 },
    ]) {
      const body = await variance(agent, { page: page.page, limit: 1 })
      expect(body.rows, `page ${page.page} shows its page`).toHaveLength(page.rows)
      expect(
        body.total_row_count,
        `page ${page.page}: the count is of the filtered SET and not of the page — case ` +
          'L2 hid 42,368.42 JOD behind exactly this mistake, including on the page past the end',
      ).toBe(DEPARTMENTS_WITH_A_VARIANCE)
    }

    // Filter-proof as well as range-proof: the count follows the filter and covers all of it.
    const oneDepartment = await variance(agent, { department: world.maintDepartmentId, page: 1, limit: 1 })
    expect(oneDepartment.total_row_count, 'one department filtered, one row counted').toBe(1)
  })
})

describe('phase-2 gate · the priced column is phase 7’s and this response has no field for it', () => {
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

  it('answers with the twelve fields the contract declares and no others', async () => {
    const list = await variance(agent, {})
    expect(list.rows, 'three departments to inspect, not zero').toHaveLength(
      DEPARTMENTS_WITH_A_VARIANCE,
    )

    for (const row of list.rows) {
      expect(
        Object.keys(row).toSorted(),
        `${row.department_id}: VarianceRow is twelve fields (contracts/rostering/declaration.ts), ` +
          'asserted as an exact set — «contains» is precisely the assertion that would not ' +
          'notice an eleventh called priced',
      ).toEqual([...VARIANCE_ROW_KEYS].toSorted())
    }
  })

  it('carries the word «priced» nowhere in the whole response', async () => {
    const list = await variance(agent, { department: world.packingDepartmentId })
    const keys = keysDeep(list)

    // The floor. Without it a response that came back empty — or a scan that stopped walking
    // — would satisfy «no priced field» while proving nothing whatever.
    expect(
      keys.length,
      'the scan must have walked a real response: the envelope plus a twelve-field row',
    ).toBeGreaterThanOrEqual(VARIANCE_ROW_KEYS.length + 3)
    expect(keys, 'and it must have reached inside the rows').toEqual(
      expect.arrayContaining([...VARIANCE_ROW_KEYS]),
    )

    expect(
      keys,
      'phase 7 owns the price lists (spec §8). A `priced` field arriving here empty would be ' +
        'read as ZERO MARGIN by the first report that touched it, which is why R-10 shows the ' +
        'column disabled with a hint rather than showing it blank',
    ).not.toContain(PHASE_SEVEN_FIELD)
  })

  it('POSITIVE CONTROL · the scan finds a planted priced field, at the top and buried', async () => {
    // Without this, a `keysDeep` that had quietly stopped recursing would look exactly like a
    // response with no priced column: the case above would pass forever.
    const list = await variance(agent, { department: world.packingDepartmentId })
    const row = list.rows.at(0)
    if (!row) throw new Error('the variance returned no row to plant a field on')

    expect(
      keysDeep({ ...list, rows: [{ ...row, priced: null }] }),
      'a priced field on the row must be found — and `null` is the shape it would really ' +
        'arrive in before phase 7 has a price list to fill it from',
    ).toContain(PHASE_SEVEN_FIELD)
    expect(
      keysDeep({ ...list, totals: { priced: '0.0000' } }),
      'and one buried in the totals must be found too, which is where a footer would grow it',
    ).toContain(PHASE_SEVEN_FIELD)
  })
})
