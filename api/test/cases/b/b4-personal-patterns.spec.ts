import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type {
  PatternRow,
  PutAssignmentResult,
  RequiredHoursResponse,
  RosterHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  JULY,
  PHOSPHATE,
  PHOSPHATE_BOUNDARY_DAY,
  corpusMonth,
  dateOf,
  datesOf,
  daysInMonth,
  isoWeekday,
  phosphateSecondsOn,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedPersonFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type CorpusCell,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case **B4** — personal patterns. `docs/requirements.md:484` (§10, group B; the brief for
 * this file cites 483, which is B3's row — B4 is the next one):
 *
 *   > Personal patterns: «KK/ناجح» and «F/طاعي» named after individuals; Sabreen's personal
 *   > roster at Golden; عودة الذنيبات (blasting expert) BB=10h×21 custom
 *
 * `gate.md` §2, the row this file is named in, verbatim:
 *
 *   > `KK/ناجح` (264 h July) and `F/طاعي` (228 h July, 6 h on the 5th and 19th) exist with
 *   > `person_id` set; `BB = 10 h × 21` for one Tadamon person; a personal pattern is
 *   > assignable only to its person
 *
 * ## The corpus failure
 *
 * Three rosters in the workbooks are not crew patterns at all. They are one man's month,
 * written into the pattern block under a code and labelled with his name: `KK` is «ناجح»
 * (ناجح سليم عبدالله المعايطة, the only employee on the type), `F` is «طاعي» (إبراهيم مصطفى
 * عبدالمعطي القواسمي), and Tadamon's `BB` is the custom roster of عودة يوسف الذنيبات, خبير
 * تفجير. Modelled as ordinary patterns they are assignable to anybody, and the first time a
 * planner drags a second man onto «ناجح» the pattern's own name becomes false for one of
 * the two — and the name is how every person in the estate finds it.
 *
 * **The label is not the man.** «طاعي» is what the sheet calls القواسمي and it appears
 * nowhere in his formal name; «ناجح» is the first word of a four-part name three other
 * people at the site could share. A5's whole lesson is that a name-keyed join breaks
 * (سامي العموش, two rows, the wrong man's hours), so the ownership here is a FOREIGN KEY —
 * `roster_pattern.person_id` — and the tests below assert the key, never the label.
 *
 * ## What is asserted, and in which layer
 *
 * The rule «assignable only to its person» is asserted TWICE, on purpose. `PUT
 * /api/assignments` answering `409 PersonalPatternMismatch` is the answer an operator meets
 * on R-5; migration 0200's `pattern_assignment_contract_guard` raising `restrict_violation`
 * is what makes the rule true of the seed loader, of the flip service and of a hand-written
 * repair statement — of every write path, rather than of the one endpoint somebody
 * remembered. Each layer carries its own positive control: the same request with the
 * generic crew pattern is accepted, and the same INSERT for the pattern's own man goes
 * through. A guard that refused everything would pass the refusal cases alone.
 *
 * ## A corpus finding this file encodes rather than assumes
 *
 * `requirements.md`'s B4 row also names **«Sabreen's personal roster at Golden», and it
 * does not exist.** `docs/phases/DECISIONS.md`, «Corpus findings that correct gate.md»:
 * Golden's pattern block is four generic codes — `M`, `K`, `S1`, `S2` — and صابرين is on
 * the shared `M` with nine other people. What is individual about her is a per-person
 * DEVIATION plus a leave plug (she missed 2026-05-02 and 8 h of annual leave topped her
 * back to exactly 500), not a pattern. So the last describe seeds Golden's four and asserts
 * every one of them has `person_id IS NULL`: an individual TREATMENT is not an individual
 * PATTERN, and building the second to record the first would put a man's absence into the
 * roster every future month reads.
 *
 * ## Day shapes come from the corpus, never from the generator
 *
 * All four Phosphate/Tadamon patterns here are AUTHORED — written straight to `pattern_day`
 * through `corpusMonth()` and `weekdayMonth()`, exactly as the workbook rows read.
 * `POST /cycles/{id}/generate` is never called, so a generator defect can neither make this
 * file pass nor make it fail; `cases/b/b3-phosphate-403-day-plan.spec.ts` owns the
 * generator. The one exception is the generic `A1` beside them, whose July days are read
 * cell for cell out of the committed fixture `phosphate-roster-2026.json` — it is here as
 * the thing a personal pattern is NOT, and as the site's own boundary-Sunday evidence.
 *
 * Red until **P2-T05** (`/patterns` and the registry), **P2-T06** (`PUT /assignments` and
 * `assignment.service.ts`) and **P2-T09** (`GET /required-hours`, `GET /roster-hours`).
 * The database halves — `person_id` on the row and the trigger's refusal — are green today,
 * which is the asymmetry the row is about: the schema already forbids the wrong data and
 * what is missing is the answer a planner can read.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every number below is the corpus's, from `gate.md` §2's B4 row, `requirements.md:484`,
// migration 0200's `roster_pattern.person_id` comment (which records all three totals), or
// the committed `phosphate-roster-2026.json`. None of them is an implementation's.

/** 22 days × 12 h = 264 h. ناجح works 1–7, 12–20 and 26–31 and rests 8–11 and 21–25. */
const KK_SECONDS = 950_400
const KK_WORK_DAYS = 22
const KK_REST_DAYS = ['08', '09', '10', '11', '21', '22', '23', '24', '25'].map(
  (day) => `${JULY}-${day}`,
)

/** 2 × 6 h + 18 × 12 h = 228 h. طاعي works 5, 6–14, 19 and 20–28. */
const F_SECONDS = 820_800
const F_TWELVE_HOUR_DAYS = 18

/**
 * طاعي's two half-shifts. Both are SUNDAYS, and that is the whole Phosphate story: a
 * half-shift is a block boundary and a block boundary is a Sunday (PD-59, spec §2.1).
 */
const F_HALF_SHIFT_DATES = ['2026-07-05', '2026-07-19'] as const

/**
 * Sundays طاعي worked WHOLE. His blocks are fourteen days, so only every other Sunday is a
 * boundary — «every 6 h day is a Sunday» runs one way and not the other, and without these
 * two the assertion above would be satisfied by an implementation that simply shortened
 * Sundays.
 */
const F_WHOLE_SUNDAYS = ['2026-07-12', '2026-07-26'] as const

/** 21 days × 10 h = 210 h. عودة rests every Wednesday and Thursday, so he WORKS Fridays. */
const BB_SECONDS = 756_000
const BB_WORK_DAYS = 21
const BB_REST_DATES = [1, 2, 8, 9, 15, 16, 22, 23, 29, 30].map((day) => dateOf(JULY, day))

/** The generic crew pattern beside them: `monthly_hours_2026[6]` = 168 h (`gate.md` §2, B3). */
const A1_JULY_SECONDS = 604_800

/** Jan = 0, so July is the seventh entry of the fixture's monthly table. */
const JULY_INDEX = 6

const TWELVE_HOURS = 43_200
const TEN_HOURS = 36_000
const HALF_SHIFT = 21_600

/** ISO weekdays. Sunday is `PHOSPHATE_BOUNDARY_DAY`; Wednesday and Thursday are عودة's rest. */
const WEDNESDAY = 3
const THURSDAY = 4
const FRIDAY = 5
const SUNDAY = 7

const JULY_FROM = '2026-07-01'
const JULY_DAYS = 31

/** Golden's own month in the corpus — `Golden Salry_5_2026.xlsx`, the workbook the finding is from. */
const GOLDEN_PERIOD = '2026-05'
const GOLDEN_FROM = '2026-05-01'
const GOLDEN_TO = '2026-05-31'

/** Golden's whole pattern block. Four generic codes; not one of them names a person. */
const GOLDEN_PATTERN_CODES = ['K', 'M', 'S1', 'S2'] as const

/** صابرين and nine others — the shared `M` is shared, which is why it carries no `person_id`. */
const GOLDEN_M_HEADCOUNT = 10

/** Everyone here was employed long before the month under test: `employed_days` = 31. */
const EMPLOYED_FROM = '2026-01-01'

/** pg's `restrict_violation` — what migration 0200's guard raises, by `ERRCODE`. */
const RESTRICT_VIOLATION = '23001'

const ARABIC = /[؀-ۿ]/

// -------------------------------------------------------------------- the day shapes

const through = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)

/**
 * A July workbook row, transcribed. Every day not named in a block is a blank rest cell,
 * which is how the corpus's own shorter rows read.
 */
function julyRow(blocks: ReadonlyArray<{ days: readonly number[]; hours: number }>): CorpusCell[] {
  const row: CorpusCell[] = Array.from({ length: daysInMonth(JULY) }, () => null)
  for (const block of blocks) for (const day of block.days) row[day - 1] = block.hours
  return row
}

/** `KK` «ناجح» — 12 h on 1–7, 12–20 and 26–31; rest on 8–11 and 21–25. */
function kkDays(shiftTypeId: string | null): DaySpec[] {
  return corpusMonth(
    JULY,
    julyRow([{ days: [...through(1, 7), ...through(12, 20), ...through(26, 31)], hours: 12 }]),
    shiftTypeId,
  )
}

/** `F` «طاعي» — 6 h on the 5th and the 19th, 12 h on 6–14 and 20–28, rest on the rest. */
function fDays(shiftTypeId: string | null): DaySpec[] {
  return corpusMonth(
    JULY,
    julyRow([
      { days: [...through(6, 14), ...through(20, 28)], hours: 12 },
      { days: [5, 19], hours: 6 },
    ]),
    shiftTypeId,
  )
}

/**
 * `BB` عودة الذنيبات — 10 h every day except Wednesday and Thursday.
 *
 * Written as the WEEKDAY RULE the corpus states rather than as a list of dates, because the
 * consequence is the interesting part: Tadamon's Type T rests Fridays and عودة does not, so
 * a site-wide «Friday is rest» would silently take a fifth of his month away.
 */
function bbDays(): DaySpec[] {
  return weekdayMonth(JULY, { hours: 10, restWeekdays: [WEDNESDAY, THURSDAY] })
}

/** `A1` for July, cell for cell out of the committed fixture. The crew's pattern, nobody's own. */
function a1JulyFromTheCorpus(shiftTypeId: string | null): DaySpec[] {
  return datesOf(JULY).map((date): DaySpec => {
    const seconds = phosphateSecondsOn('A1', date)
    if (seconds === undefined) throw new Error(`${date} is outside the corpus fixture's range`)
    return seconds > 0
      ? { date, day_kind: 'work', seconds, shift_type_id: shiftTypeId }
      : { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
  })
}

const workDays = (days: readonly DaySpec[]): DaySpec[] =>
  days.filter((day) => day.day_kind === 'work')

const restDates = (days: readonly DaySpec[]): string[] =>
  days.filter((day) => day.day_kind === 'rest').map((day) => day.date)

// ------------------------------------------------------------------------ the world

type Man = {
  personId: string
  contractId: string
  departmentId: string
  nameAr: string
}

type World = {
  phosphateSiteId: string
  phosphateDepartmentId: string
  tadamonSiteId: string
  goldenSiteId: string
  /** ناجح سليم عبدالله المعايطة — the only employee on the type `KK` is named after. */
  najeh: Man
  /** إبراهيم مصطفى عبدالمعطي القواسمي, whom the sheet calls «طاعي». */
  taei: Man
  /** عودة يوسف الذنيبات, خبير تفجير — Tadamon's `BB`. */
  odeh: Man
  /** A Phosphate colleague with no personal pattern at all. The man `KK` is refused for. */
  crewmate: Man
  /** صابرين at Golden, who has a deviation and a leave plug and no pattern of her own. */
  sabreen: Man
  goldenCrew: readonly string[]
  kkId: string
  fId: string
  bbId: string
  a1Id: string
  goldenM: string
  goldenPatternIds: readonly string[]
}

async function seedMan(options: {
  n: number
  nameAr: string
  siteId: string
  departmentId: string
  jobTitleId: string
}): Promise<Man> {
  const person = await seedPersonFixture({ n: options.n, nameAr: options.nameAr })
  const contract = await seedContractFixture({
    n: options.n,
    personId: person.id,
    siteId: options.siteId,
    departmentId: options.departmentId,
    jobTitleId: options.jobTitleId,
    effectiveFrom: EMPLOYED_FROM,
  })
  return {
    personId: person.id,
    contractId: contract.id,
    departmentId: options.departmentId,
    nameAr: options.nameAr,
  }
}

/**
 * Three sites, fourteen people, eight patterns — and NO segment on any of the three
 * personal patterns.
 *
 * That omission is deliberate: «a personal pattern assigned to its own person is accepted»
 * is a claim about `PUT /assignments`, and a world that had already made the assignment
 * through the fixture would leave the endpoint nothing to do but split. The describes that
 * need the segments call `assignEachManToHisOwnPattern()` themselves.
 */
async function buildWorld(): Promise<World> {
  const phosphate = await seedOrgFixture({ n: 1, clientCode: 'CST-PHOS', siteCode: 'STE-PHOS' })
  const tadamon = await seedOrgFixture({ n: 2, clientCode: 'CST-TDMN', siteCode: 'STE-TDMN' })
  const golden = await seedOrgFixture({ n: 3, clientCode: 'CST-GLDN', siteCode: 'STE-GLDN' })
  const lookups = await seedLookupsFixture({ commercialContractId: phosphate.commercialContractId })
  const jobTitleId = lookups.jobTitleIds[0]
  const shifts = await seedShiftTypesFixture({ siteId: phosphate.siteId })

  const najeh = await seedMan({
    n: 1,
    nameAr: 'ناجح سليم عبدالله المعايطة',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    jobTitleId,
  })
  const taei = await seedMan({
    n: 2,
    nameAr: 'إبراهيم مصطفى عبدالمعطي القواسمي',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    jobTitleId,
  })
  const crewmate = await seedMan({
    n: 4,
    nameAr: 'زميله على الطاقم A1',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    jobTitleId,
  })
  const odeh = await seedMan({
    n: 3,
    nameAr: 'عودة يوسف الذنيبات',
    siteId: tadamon.siteId,
    departmentId: tadamon.openDepartmentId,
    jobTitleId,
  })

  // `KK` carries the twelve-hour daily (no handover, and no half-shift anywhere in his
  // month); `F` carries the morning shift, whose 12:00 handover is the only thing in the
  // catalogue that produces a six-hour day at all. `BB` carries none: Tadamon's ten-hour
  // day has no shift type in this phase, and B4 is about `person_id`, not about windows.
  const kk = await seedPatternFixture({
    n: 1,
    code: 'KK',
    nameAr: 'ناجح',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    personId: najeh.personId,
    days: kkDays(shifts.dailyId),
  })
  const f = await seedPatternFixture({
    n: 2,
    code: 'F',
    nameAr: 'طاعي',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    personId: taei.personId,
    days: fDays(shifts.morningId),
  })
  const bb = await seedPatternFixture({
    n: 3,
    code: 'BB',
    nameAr: 'عودة الذنيبات',
    siteId: tadamon.siteId,
    departmentId: tadamon.openDepartmentId,
    personId: odeh.personId,
    days: bbDays(),
  })
  const a1 = await seedPatternFixture({
    n: 4,
    code: 'A1',
    nameAr: 'الفوسفات A1 — صباحي ثابت',
    siteId: phosphate.siteId,
    departmentId: phosphate.openDepartmentId,
    days: a1JulyFromTheCorpus(shifts.morningId),
  })

  // Golden's whole pattern block: four generic codes, no `person_id`, and no days — B1 and
  // B9 own Golden's hours (`K` 12×27, `S1` 16×16, `S2` 15×16) and the corpus does not tell
  // this file WHICH sixteen days `S1` guarded. A shape invented here would be a golden
  // number from nowhere; the finding under test is the `person_id` column and nothing else.
  const goldenPatternIds: string[] = []
  for (const [index, patternCode] of GOLDEN_PATTERN_CODES.entries()) {
    const pattern = await seedPatternFixture({
      n: 11 + index,
      code: patternCode,
      siteId: golden.siteId,
      departmentId: golden.openDepartmentId,
      periodStart: GOLDEN_FROM,
      periodEnd: GOLDEN_TO,
    })
    goldenPatternIds.push(pattern.id)
  }
  const goldenM = goldenPatternIds[GOLDEN_PATTERN_CODES.indexOf('M')]
  if (!goldenM) throw new Error('Golden has no `M` — the shared pattern the finding is about')

  const goldenCrew: string[] = []
  let sabreen: Man | undefined
  for (let index = 0; index < GOLDEN_M_HEADCOUNT; index += 1) {
    const n = 21 + index
    const man = await seedMan({
      n,
      nameAr: index === 0 ? 'صابرين' : `عامل الذهبية ${index + 1}`,
      siteId: golden.siteId,
      departmentId: golden.openDepartmentId,
      jobTitleId,
    })
    await seedAssignmentFixture({
      n,
      employmentContractId: man.contractId,
      rosterPatternId: goldenM,
      validFrom: GOLDEN_FROM,
      reason: 'النمط المشترك M',
    })
    goldenCrew.push(man.personId)
    if (index === 0) sabreen = man
  }
  if (!sabreen) throw new Error('صابرين was not seeded')

  return {
    phosphateSiteId: phosphate.siteId,
    phosphateDepartmentId: phosphate.openDepartmentId,
    tadamonSiteId: tadamon.siteId,
    goldenSiteId: golden.siteId,
    najeh,
    taei,
    odeh,
    crewmate,
    sabreen,
    goldenCrew,
    kkId: kk.id,
    fId: f.id,
    bbId: bb.id,
    a1Id: a1.id,
    goldenM,
    goldenPatternIds,
  }
}

/** The three open-ended July segments, each man on the pattern that names him. */
async function assignEachManToHisOwnPattern(world: World): Promise<void> {
  await seedAssignmentFixture({
    n: 1,
    employmentContractId: world.najeh.contractId,
    rosterPatternId: world.kkId,
    validFrom: JULY_FROM,
    reason: 'روستره الشخصي',
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: world.taei.contractId,
    rosterPatternId: world.fId,
    validFrom: JULY_FROM,
    reason: 'روستره الشخصي',
  })
  await seedAssignmentFixture({
    n: 3,
    employmentContractId: world.odeh.contractId,
    rosterPatternId: world.bbId,
    validFrom: JULY_FROM,
    reason: 'روستره الشخصي',
  })
}

// --------------------------------------------------------------------- the endpoints

type PatternList = { rows: PatternRow[]; total_row_count: number }

async function listPatterns(agent: Agent, query: Record<string, string>): Promise<PatternList> {
  const response = await agent.get('/api/patterns').query(query)
  expect(response.status, response.text).toBe(200)
  return response.body as PatternList
}

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: JULY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[] }
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent
    .get('/api/roster-hours')
    .query({ contract: contractId, period: JULY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[] }
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

const codesOf = (list: PatternList): string[] => list.rows.map((row) => row.code).toSorted()

// ------------------------------------------------------------------- the day queries

async function patternDays(
  rosterPatternId: string,
): Promise<Array<{ date: string; day_kind: string; seconds: number }>> {
  const { rows } = await ownerPool().query<{ date: string; day_kind: string; seconds: number }>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [rosterPatternId],
  )
  return rows
}

async function segmentsOf(
  employmentContractId: string,
): Promise<Array<{ id: string; roster_pattern_id: string; valid_from: string }>> {
  const { rows } = await ownerPool().query<{
    id: string
    roster_pattern_id: string
    valid_from: string
  }>(
    `SELECT id, roster_pattern_id, to_char(valid_from, 'YYYY-MM-DD') AS valid_from
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from`,
    [employmentContractId],
  )
  return rows
}

/** The INSERT the API's 409 is a translation of — issued as the OWNER, not as the app role. */
async function insertSegmentDirectly(options: {
  n: number
  man: Man
  rosterPatternId: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO pattern_assignment
       (id, person_id, employment_contract_id, department_id, roster_pattern_id,
        valid_from, valid_to, reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, NULL, $7, 'b4-spec')`,
    [
      fixtureId('ASGNX', options.n),
      options.man.personId,
      options.man.contractId,
      options.man.departmentId,
      options.rosterPatternId,
      JULY_FROM,
      'إسناد مباشر — اختبار الزناد',
    ],
  )
}

// ============================================================================ the specs

describe('B4 · the three shapes, straight from the corpus', () => {
  // Asserted before a single row is written and before any endpoint is called. If the
  // arithmetic below does not hold, every total this file asks the API for is a number
  // nobody can source, and «264 h» would only ever mean «whatever the walk returned».

  it('gives ناجح 22 twelve-hour days and nine of rest — 264 h', () => {
    const days = kkDays(null)

    expect(days, 'July has 31 days and a pattern owes a row for each').toHaveLength(JULY_DAYS)
    expect(workDays(days), '22 days on, and the type has exactly one employee').toHaveLength(
      KK_WORK_DAYS,
    )
    expect(
      restDates(days),
      'his two rest blocks are 8–11 and 21–25 — four days then five, not a weekly cycle',
    ).toEqual(KK_REST_DAYS)
    for (const day of workDays(days)) {
      expect(day.seconds, `${day.date} is a whole twelve-hour day; KK has no half-shift`).toBe(
        TWELVE_HOURS,
      )
    }
    expect(requiredSecondsOf(days), '22 × 12 h = 264 h = 950,400 s').toBe(KK_SECONDS)
  })

  it('gives طاعي two six-hour Sundays and eighteen twelve-hour days — 228 h', () => {
    const days = fDays(null)
    const halfShifts = days.filter((day) => day.seconds === HALF_SHIFT)
    const wholeShifts = days.filter((day) => day.seconds === TWELVE_HOURS)

    expect(
      halfShifts.map((day) => day.date),
      'the block boundaries, and the only two short days in his month',
    ).toEqual([...F_HALF_SHIFT_DATES])
    expect(wholeShifts, 'eighteen whole days: 6–14 and 20–28').toHaveLength(F_TWELVE_HOUR_DAYS)
    expect(
      requiredSecondsOf(days),
      '2 × 6 h + 18 × 12 h = 228 h = 820,800 s — sixty hours more than the A1 crew ' +
        'beside him in the same month, which is why the roster is his and not theirs',
    ).toBe(F_SECONDS)
    expect(days.filter((day) => day.day_kind === 'rest'), 'rest on 1–4, 15–18 and 29–31').toHaveLength(
      11,
    )
  })

  it('rests عودة every Wednesday and Thursday, so he works Fridays — 210 h', () => {
    const days = bbDays()

    expect(
      restDates(days),
      'ten rest days, and every one of them is a Wednesday or a Thursday',
    ).toEqual(BB_REST_DATES)
    expect(workDays(days), '21 days on').toHaveLength(BB_WORK_DAYS)
    for (const day of workDays(days)) {
      expect(day.seconds, `${day.date} is a ten-hour day`).toBe(TEN_HOURS)
    }
    expect(requiredSecondsOf(days), '21 × 10 h = 210 h = 756,000 s').toBe(BB_SECONDS)

    // The consequence, stated as an assertion because it is the thing a site-wide rule
    // would get wrong: Tadamon's Type T rests Fridays and عودة does not. Five Fridays at
    // ten hours is a quarter of his month.
    const fridays = days.filter((day) => isoWeekday(day.date) === FRIDAY)
    expect(fridays, 'July 2026 holds five Fridays').toHaveLength(5)
    expect(
      fridays.every((day) => day.day_kind === 'work'),
      'he works every one of them — «Friday is rest» is Type T\'s rule, not his',
    ).toBe(true)
  })

  it('separates the three totals from the crew pattern they sit beside', () => {
    // BR-14 in one line. `A1` is the same site and the same month and it is 168 h; the
    // three personal rosters are 264, 228 and 210. Four different answers to "what does
    // July demand", and a lookup by bare code cannot tell them apart.
    expect(
      rosterSecondsOf(a1JulyFromTheCorpus(null)),
      "the committed fixture's own July total for A1",
    ).toBe(A1_JULY_SECONDS)
    expect(
      PHOSPHATE.patterns.A1?.monthly_seconds_2026[JULY_INDEX],
      "and the same number in the extraction's monthly table — gate.md's 168 for July",
    ).toBe(A1_JULY_SECONDS)
    expect(
      new Set([KK_SECONDS, F_SECONDS, BB_SECONDS, A1_JULY_SECONDS]).size,
      'four distinct totals, so no two of these assertions can be satisfied by one walk',
    ).toBe(4)
  })
})

describe('B4 · the three personal patterns exist, each named after the man who works it', () => {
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
    // Per TEST: `test/setup.ts` truncates in a `beforeEach`, and that takes the
    // `user_account` row `asStaff()` seeds with it.
    world = await buildWorld()
    await assignEachManToHisOwnPattern(world)
    agent = (await app.asStaff()).agent
  })

  it('carries person_id on the row — the key, not the label', async () => {
    const { rows } = await ownerPool().query<{
      code: string
      name_ar: string
      person_id: string | null
      person_name: string | null
    }>(
      `SELECT p.code, p.name_ar, p.person_id, pr.name_ar AS person_name
         FROM roster_pattern p
         LEFT JOIN person pr ON pr.id = p.person_id
        WHERE p.code IN ('KK', 'F', 'BB', 'A1')
        ORDER BY p.code`,
      [],
    )

    expect(rows.map((row) => row.code), 'four patterns: three personal and one crew').toEqual([
      'A1',
      'BB',
      'F',
      'KK',
    ])
    const byCode = new Map(rows.map((row) => [row.code, row]))

    expect(byCode.get('KK')?.person_id, '«ناجح» belongs to ناجح المعايطة by id').toBe(
      world.najeh.personId,
    )
    expect(byCode.get('BB')?.person_id, 'Tadamon\'s BB belongs to عودة الذنيبات').toBe(
      world.odeh.personId,
    )

    // The one that makes the point on its own. The sheet calls him «طاعي»; his name is
    // إبراهيم مصطفى عبدالمعطي القواسمي, and «طاعي» is nowhere in it. A5's name-keyed join
    // would find nobody here, or would find the wrong man — so ownership is a foreign key.
    expect(byCode.get('F')?.person_id, '«طاعي» belongs to القواسمي by id, not by name').toBe(
      world.taei.personId,
    )
    expect(byCode.get('F')?.name_ar, 'the label the workbook writes').toBe('طاعي')
    expect(
      byCode.get('F')?.person_name?.includes('طاعي'),
      'and it appears nowhere in his formal name — which is exactly why person_id exists',
    ).toBe(false)
    expect(byCode.get('F')?.person_name, 'the man the label points at').toBe(world.taei.nameAr)

    // The contrast that makes `person_id` mean something rather than be a column everybody
    // fills in: the crew pattern in the same scope and month has none.
    expect(
      byCode.get('A1')?.person_id,
      'A1 is the crew\'s, and a crew pattern that named a man would be assignable to nobody else',
    ).toBeNull()
  })

  it('answers 264 h, 228 h and 210 h for المطلوب', async () => {
    const najeh = await requiredHours(agent, world.najeh.contractId)
    const taei = await requiredHours(agent, world.taei.contractId)
    const odeh = await requiredHours(agent, world.odeh.contractId)

    expect(najeh.person_id, 'the row is about the man who owns the pattern').toBe(
      world.najeh.personId,
    )
    expect(najeh.required.seconds, 'ناجح: 22 × 12 h = 264 h').toBe(KK_SECONDS)
    expect(taei.required.seconds, 'طاعي: 2 × 6 h + 18 × 12 h = 228 h').toBe(F_SECONDS)
    expect(odeh.required.seconds, 'عودة: 21 × 10 h = 210 h').toBe(BB_SECONDS)

    for (const [name, response] of [
      ['ناجح', najeh],
      ['طاعي', taei],
      ['عودة', odeh],
    ] as const) {
      expect(response.employed_days, `${name} was employed all 31 days of July`).toBe(JULY_DAYS)
      expect(
        response.absence_reduction.seconds,
        `nothing is absent, so ${name}'s total is the pattern and only the pattern`,
      ).toBe(0)
      expect(response.absence_source, 'and the honest no-op says its own name').toBe('NoAbsences')
    }
  })

  it('agrees with roster_hours to the second, because July 2026 carries no public holiday', async () => {
    // PRD-INV-22's two quantities COINCIDE here, and the reason is stated rather than
    // assumed: `required` excludes public holidays and `roster` includes them, and this
    // month has none in the corpus. The floor below is what makes the agreement evidence
    // of that instead of evidence that one endpoint is answering both questions.
    const { rows: holidays } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM holiday WHERE date BETWEEN $1::date AND $2::date`,
      [JULY_FROM, dateOf(JULY, JULY_DAYS)],
    )
    expect(
      Number(holidays[0]?.count ?? '0'),
      'no public holiday in July 2026 anywhere in the corpus',
    ).toBe(0)

    const { rows: phDays } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pattern_day WHERE day_kind = 'public_holiday'`,
    )
    expect(
      Number(phDays[0]?.count ?? '0'),
      'and therefore not one public_holiday day in any of the four patterns',
    ).toBe(0)

    for (const [name, contractId, seconds] of [
      ['ناجح', world.najeh.contractId, KK_SECONDS],
      ['طاعي', world.taei.contractId, F_SECONDS],
      ['عودة', world.odeh.contractId, BB_SECONDS],
    ] as const) {
      const roster = await rosterHours(agent, contractId)
      expect(
        roster.roster.seconds,
        `${name}'s roster_hours equals his المطلوب only because no PH day separates them`,
      ).toBe(seconds)
    }
  })

  it('lists all four through GET /patterns with their own period totals', async () => {
    const list = await listPatterns(agent, { site: world.phosphateSiteId, period: JULY })

    expect(codesOf(list), 'three Phosphate patterns in July: the crew\'s and two men\'s').toEqual([
      'A1',
      'F',
      'KK',
    ])
    expect(list.total_row_count, 'INV-9: a list states its count over the full set').toBe(3)

    const byCode = new Map(list.rows.map((row) => [row.code, row]))
    expect(byCode.get('KK')?.period_seconds, 'KK demands 264 h of July').toBe(KK_SECONDS)
    expect(byCode.get('F')?.period_seconds, 'F demands 228 h of the same July').toBe(F_SECONDS)
    expect(byCode.get('A1')?.period_seconds, 'and A1 beside them demands 168 h').toBe(
      A1_JULY_SECONDS,
    )
    expect(byCode.get('KK')?.person_id, 'the list carries the ownership R-3 has to show').toBe(
      world.najeh.personId,
    )
    expect(byCode.get('KK')?.authored, 'authored, not generated — it came from a workbook row').toBe(
      true,
    )

    // Tadamon's is at another site and BR-14 keeps it there, whatever its code.
    const tadamon = await listPatterns(agent, { site: world.tadamonSiteId, period: JULY })
    expect(codesOf(tadamon), 'BB lives at Tadamon and nowhere else').toEqual(['BB'])
    expect(tadamon.rows.at(0)?.period_seconds, 'and demands 210 h').toBe(BB_SECONDS)
  })
})

describe("B4 · طاعي's half-shifts are block boundaries, and a block boundary is a Sunday", () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('wrote 6 h on 2026-07-05 and 2026-07-19 and on no other day', async () => {
    const days = await patternDays(world.fId)
    const short = days.filter((day) => day.seconds === HALF_SHIFT)

    expect(days, 'a July pattern owes 31 rows').toHaveLength(JULY_DAYS)
    expect(
      short.map((day) => day.date),
      'the two half-shifts reached pattern_day as 21,600 s — the gate row names both dates',
    ).toEqual([...F_HALF_SHIFT_DATES])
    for (const day of short) {
      expect(day.day_kind, `${day.date} is half a shift and still a WORK day`).toBe('work')
    }
  })

  it('puts both of them on a Sunday — the weekday every Phosphate block turns over on', async () => {
    for (const date of F_HALF_SHIFT_DATES) {
      expect(
        isoWeekday(date),
        `${date} is a Sunday; a half-shift is a block boundary and PD-59 fixes the boundary ` +
          'weekday on the CYCLE, so a pattern whose short day drifted off Sunday would be a ' +
          'pattern whose blocks had drifted',
      ).toBe(SUNDAY)
    }
    expect(
      PHOSPHATE_BOUNDARY_DAY,
      "and Sunday is the site's declared boundary day, not this file's opinion",
    ).toBe(SUNDAY)

    // The same two Sundays the CREW pattern turns over on, read out of the committed
    // fixture. The boundary belongs to the site's cycle, not to the man's roster.
    const a1JulySundays = (PHOSPHATE.patterns.A1?.six_hour_days ?? []).filter((date) =>
      date.startsWith(JULY),
    )
    expect(
      a1JulySundays,
      'A1 turns over on all four July Sundays — 7-on/7-off, every week a boundary',
    ).toEqual(['2026-07-05', '2026-07-12', '2026-07-19', '2026-07-26'])
    for (const date of F_HALF_SHIFT_DATES) {
      expect(
        a1JulySundays.includes(date),
        `${date} is a boundary for the crew too — the two rosters share the site's cycle phase`,
      ).toBe(true)
    }
  })

  it('leaves the other two Sundays whole — «every 6 h day is a Sunday» runs one way only', async () => {
    // The control. طاعي's blocks are fourteen days, so only every OTHER Sunday is a
    // boundary for him. Without this, an implementation that simply shortened Sundays
    // would satisfy every assertion above, and B3's «58/58 boundary Sundays» would have
    // been reduced to «Sundays are short».
    const days = await patternDays(world.fId)
    const byDate = new Map(days.map((day) => [day.date, day]))

    for (const date of F_WHOLE_SUNDAYS) {
      expect(isoWeekday(date), `${date} is a Sunday`).toBe(SUNDAY)
      expect(
        byDate.get(date)?.seconds,
        `and طاعي worked it WHOLE — his block runs fourteen days, so the 12th and the 26th ` +
          'are mid-block and not boundaries',
      ).toBe(TWELVE_HOURS)
    }

    const sundays = days.filter((day) => isoWeekday(day.date) === SUNDAY)
    expect(sundays, 'July 2026 holds four Sundays').toHaveLength(4)
    expect(
      sundays.filter((day) => day.seconds === HALF_SHIFT),
      'two of the four, never all of them',
    ).toHaveLength(2)
  })
})

describe('B4 · a personal pattern is assignable only to its person', () => {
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

  it('accepts KK for ناجح through PUT /api/assignments', async () => {
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.najeh.contractId,
      department_id: world.najeh.departmentId,
      roster_pattern_id: world.kkId,
      valid_from: JULY_FROM,
      valid_to: null,
      reason: 'روستره الشخصي — تموز ٢٠٢٦',
    })

    expect(response.status, response.text).toBeLessThan(300)
    const result = response.body as PutAssignmentResult
    expect(
      result.outcome,
      'nothing stands on his contract, so the segment is opened rather than split',
    ).toBe('opened')

    const segments = await segmentsOf(world.najeh.contractId)
    expect(segments, 'one segment, on the pattern that carries his name').toHaveLength(1)
    expect(segments.at(0)?.roster_pattern_id).toBe(world.kkId)
    expect(segments.at(0)?.valid_from).toBe(JULY_FROM)
  })

  it('refuses KK for his crewmate with 409 PersonalPatternMismatch, and writes nothing', async () => {
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.crewmate.contractId,
      department_id: world.crewmate.departmentId,
      roster_pattern_id: world.kkId,
      valid_from: JULY_FROM,
      valid_to: null,
      reason: 'محاولة إسناد نمط شخصي لشخص آخر',
    })

    expect(response.status, response.text).toBe(409)
    const envelope = response.body as {
      code: string
      message_ar: string
      message_en: string
      details: Record<string, unknown>
      trace_id: string
    }
    expect(
      envelope.code,
      'the trigger raised a 23001; the API owes the planner a domain code, not a 500',
    ).toBe(DOMAIN_ERROR_CODES.PersonalPatternMismatch)
    expect(envelope.message_ar, 'the operator reads Arabic first').toMatch(ARABIC)
    expect(envelope.message_ar).not.toBe(envelope.message_en)
    expect(envelope.trace_id, 'every envelope carries one (CONVENTIONS §4)').toBeTruthy()

    const spoken = `${envelope.message_ar} ${envelope.message_en} ${JSON.stringify(envelope.details)}`
    expect(
      spoken.includes(world.najeh.personId) || spoken.includes('KK') || spoken.includes('ناجح'),
      'the answer names the man the pattern belongs to — «mismatch» alone tells a planner ' +
        'their drag failed and not who is standing in the way',
    ).toBe(true)

    // Nothing half-applied. A 409 that had written the segment anyway would put a second
    // man on «ناجح» and make the pattern's own name false for one of the two.
    expect(
      await segmentsOf(world.crewmate.contractId),
      'the refusal wrote nothing at all',
    ).toEqual([])
  })

  it('accepts the generic A1 for that same crewmate on that same day', async () => {
    // The control for the case above. Without it, an `assignment.service.ts` that answered
    // 409 to every PUT would pass the refusal and the ordinary act of putting a man on his
    // crew's roster would be impossible through the API while B4 reported green.
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.crewmate.contractId,
      department_id: world.crewmate.departmentId,
      roster_pattern_id: world.a1Id,
      valid_from: JULY_FROM,
      valid_to: null,
      reason: 'الطاقم A1',
    })

    expect(response.status, response.text).toBeLessThan(300)
    const segments = await segmentsOf(world.crewmate.contractId)
    expect(
      segments.at(0)?.roster_pattern_id,
      'the refusal is about the pattern naming another man, not about him, the date or PUT',
    ).toBe(world.a1Id)
  })

  it("raises restrict_violation on a direct INSERT — the rule holds on every write path", async () => {
    // The API answer is what an operator meets; THIS is what makes it true of the seed
    // loader, of the flip service and of a hand-written repair statement. Issued as the
    // OWNER on purpose: migration 0200's `pattern_assignment_contract_guard` is a trigger,
    // not a grant, so there is no privilege to be short of and no role to hide behind.
    await expect(
      insertSegmentDirectly({ n: 1, man: world.crewmate, rosterPatternId: world.kkId }),
      'a personal pattern reaches pattern_assignment for one person only',
    ).rejects.toMatchObject({ code: RESTRICT_VIOLATION })

    const refusal = await insertSegmentDirectly({
      n: 2,
      man: world.crewmate,
      rosterPatternId: world.kkId,
    }).then(
      () => undefined,
      (cause: unknown) => cause as { message?: string },
    )
    expect(
      refusal?.message,
      'the guard runs four checks and this one names ناجح, so a reader knows which fired',
    ).toContain(world.najeh.personId)

    // The control at the same layer: the identical statement for the pattern's OWN man goes
    // through. A trigger that refused every insert would satisfy the two attempts above.
    await insertSegmentDirectly({ n: 3, man: world.najeh, rosterPatternId: world.kkId })
    expect(
      await segmentsOf(world.najeh.contractId),
      'ناجح gets his own roster; the guard refuses the pattern to everybody else',
    ).toHaveLength(1)
    expect(
      await segmentsOf(world.crewmate.contractId),
      'and both refusals left the crewmate with nothing',
    ).toEqual([])
  })
})

describe('B4 · GET /api/patterns?person= returns only the patterns that name him', () => {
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
    await assignEachManToHisOwnPattern(world)
    agent = (await app.asStaff()).agent
  })

  it('narrows the site\'s three July patterns to the one that carries his id', async () => {
    // The floor first: without `person` the same scope answers three, so the filter has
    // something to exclude and «only his» is not a query that returns everything.
    const everything = await listPatterns(agent, { site: world.phosphateSiteId, period: JULY })
    expect(codesOf(everything), 'the crew pattern and both personal ones').toEqual([
      'A1',
      'F',
      'KK',
    ])

    const his = await listPatterns(agent, {
      site: world.phosphateSiteId,
      period: JULY,
      person: world.najeh.personId,
    })
    expect(codesOf(his), 'only «ناجح» — R-3\'s person filter finds the rosters that name a man').toEqual(
      ['KK'],
    )
    expect(his.total_row_count, 'one row, and the count says so over the full set').toBe(1)
    expect(his.rows.at(0)?.person_id, 'and it is his').toBe(world.najeh.personId)

    // طاعي's is at the same site in the same month and must not come back with it.
    const taei = await listPatterns(agent, {
      site: world.phosphateSiteId,
      period: JULY,
      person: world.taei.personId,
    })
    expect(codesOf(taei), 'each man sees his own and no colleague\'s').toEqual(['F'])
  })

  it('returns nothing for a man who has no pattern of his own, however many he works', async () => {
    // The crewmate is on A1 in the corpus's sense and A1 is not HIS. `person=` filters on
    // `roster_pattern.person_id`, not on who happens to be assigned — a generic pattern
    // returned here would make the filter useless for the only thing it is for.
    await seedAssignmentFixture({
      n: 4,
      employmentContractId: world.crewmate.contractId,
      rosterPatternId: world.a1Id,
      validFrom: JULY_FROM,
      reason: 'الطاقم A1',
    })

    const his = await listPatterns(agent, {
      site: world.phosphateSiteId,
      period: JULY,
      person: world.crewmate.personId,
    })
    expect(
      his.rows,
      'a crew pattern he works is the crew\'s, not his — B4 is about ownership, not attendance',
    ).toEqual([])
    expect(his.total_row_count).toBe(0)
  })

  it('keeps BB at Tadamon — the person filter does not reach across a site (BR-14)', async () => {
    const atPhosphate = await listPatterns(agent, {
      site: world.phosphateSiteId,
      period: JULY,
      person: world.odeh.personId,
    })
    expect(
      atPhosphate.rows,
      'عودة\'s roster is not a Phosphate pattern, and a filter that ignored the site ' +
        'would be the cross-file join B1 exists to forbid',
    ).toEqual([])

    const atTadamon = await listPatterns(agent, {
      site: world.tadamonSiteId,
      period: JULY,
      person: world.odeh.personId,
    })
    expect(codesOf(atTadamon), 'and it is exactly where he works').toEqual(['BB'])
    expect(atTadamon.rows.at(0)?.person_id).toBe(world.odeh.personId)
  })
})

describe('B4 · Golden has no personal pattern — an individual TREATMENT is not an individual PATTERN', () => {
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

  it('holds four generic codes and not one person_id', async () => {
    const golden = await listPatterns(agent, { site: world.goldenSiteId, period: GOLDEN_PERIOD })

    expect(
      codesOf(golden),
      'Golden\'s whole pattern block is M, K, S1 and S2 — four codes, no personally-named entry',
    ).toEqual([...GOLDEN_PATTERN_CODES])
    expect(golden.total_row_count, 'four, and the count says so').toBe(
      GOLDEN_PATTERN_CODES.length,
    )
    expect(
      golden.rows.filter((row) => row.person_id !== null).map((row) => row.code),
      'requirements.md:484 names «Sabreen\'s personal roster at Golden» and the workbook does ' +
        'not hold one: what is individual about her is a per-person DEVIATION plus a leave ' +
        'plug (she missed 2026-05-02 and 8 h of annual leave topped her back to exactly 500). ' +
        'An individual TREATMENT is not an individual PATTERN, and recording it as one would ' +
        'put a single absence into the roster every future month reads ' +
        '(DECISIONS.md, «Corpus findings that correct gate.md»)',
    ).toEqual([])
  })

  it('populates person_id on the same endpoint at Phosphate — the nulls are a fact, not a gap', async () => {
    // The positive control for the scan above. `person_id: null` four times over proves
    // nothing on its own: a list that never selected the column, or an endpoint that
    // dropped it, would answer exactly the same way. So the identical query at another
    // site, in the month those patterns live in, has to come back carrying two of them.
    const phosphate = await listPatterns(agent, { site: world.phosphateSiteId, period: JULY })
    const owned = phosphate.rows.filter((row) => row.person_id !== null)

    expect(
      owned.map((row) => row.code).toSorted(),
      'the field is populated where the corpus has an owner, and empty where it has none',
    ).toEqual(['F', 'KK'])
    expect(owned.map((row) => row.person_id).toSorted()).toEqual(
      [world.najeh.personId, world.taei.personId].toSorted(),
    )
  })

  it('puts صابرين on the shared M with nine other people', async () => {
    const { rows } = await ownerPool().query<{
      person_id: string
      count: string
      pattern_person_id: string | null
    }>(
      `SELECT a.person_id,
              count(*) OVER ()::text AS count,
              p.person_id AS pattern_person_id
         FROM pattern_assignment a
         JOIN roster_pattern p ON p.id = a.roster_pattern_id
        WHERE a.roster_pattern_id = $1
        ORDER BY a.person_id`,
      [world.goldenM],
    )

    expect(
      Number(rows[0]?.count ?? '0'),
      'ten people on one pattern — the number is what makes «shared» a fact rather than a word',
    ).toBe(GOLDEN_M_HEADCOUNT)
    expect(new Set(rows.map((row) => row.person_id)).size, 'ten distinct people').toBe(
      GOLDEN_M_HEADCOUNT,
    )
    expect(
      rows.some((row) => row.person_id === world.sabreen.personId),
      'صابرين among them, on the same M as everybody else',
    ).toBe(true)
    expect(new Set(world.goldenCrew).size, 'and the world seeded ten of them').toBe(
      GOLDEN_M_HEADCOUNT,
    )
    expect(
      rows[0]?.pattern_person_id,
      'a pattern ten people work CANNOT carry a person_id — the personal-pattern guard ' +
        'would refuse nine of the ten the moment it did',
    ).toBeNull()
  })

  it('answers nothing for GET /patterns?person=صابرين', async () => {
    const hers = await listPatterns(agent, {
      site: world.goldenSiteId,
      period: GOLDEN_PERIOD,
      person: world.sabreen.personId,
    })

    expect(
      hers.rows,
      'the roster requirements.md attributes to her is a roster the corpus does not hold; ' +
        'the honest answer is an empty list, not a pattern invented to match the sentence',
    ).toEqual([])
    expect(hers.total_row_count).toBe(0)
  })
})
