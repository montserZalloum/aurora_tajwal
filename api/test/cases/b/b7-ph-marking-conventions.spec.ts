import type {
  BillingTreatment,
  DayKind,
  HolidayCalendarRow,
  HolidayRow,
  RequiredHoursResponse,
  RosterHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  MAY,
  MAY_PH_BLOCK,
  applyPublicHolidays,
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
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case **B7**, `docs/requirements.md` line 487:
 *
 *   > Golden Eid days = plain rest (no PH) vs Maint/Cementra PH-marked — same holiday,
 *   > different conventions | PH-marking inconsistency; migration hazard | Golden vs Maint 5
 *
 * `gate.md` §2's row for this file:
 *
 *   > one calendar: Eid al-Adha 2026-05-27 block of 4; Golden's contract has
 *   > `recognised = false` and Maint's `recognised = true`; the pattern days are
 *   > `public_holiday` for both (payroll effect is binding); the billing treatment differs
 *   > per contract; a missing recognition row resolves to the DD-8 default with a `warning`
 *
 * ## Two corrections to that row, both recorded in `DECISIONS.md`
 *
 * **The block is SIX days, 2026-05-25 to 2026-05-30, not «2026-05-27 block of 4».** One
 * contiguous run marked `PH` in every PH-marking pattern of every May workbook — GAS (3
 * patterns), Cementra, Cementra Other and Maint (20 of its 21). `HOLIDAYS_2026` covers only
 * five of the six (2026-05-26 has no entry at all), and neither four days nor five can
 * produce `FR-FRI-7`'s 48 h Eid lump: 48 = 6 × 8, and six eight-hour days is the only way to
 * reach it. `MAY_PH_BLOCK` in the fixture module is the corrected block and this file uses
 * nothing else.
 *
 * **The corpus never NAMES the holiday.** The workbooks write the literal string `PH` and
 * nothing more, so the split between عيد الاستقلال and عيد الأضحى inside the block is an
 * inference from the analysis layer rather than an observation. The six rows are created
 * here under one generic name and **this spec asserts no name for any day of the block** —
 * it asserts the block's shape, which the corpus does show.
 *
 * ## What the case is actually about
 *
 * FR-FRI-11 puts every holiday on two levels. The **internal payroll effect is binding**: a
 * work day on a calendar holiday becomes `public_holiday`, leaves المطلوب and stays in
 * `roster_hours`, for every pattern in the legal entity and whatever any client thinks of
 * the day. The **billing recognition is a contract option**: Maint recognises the block and
 * is billed `as_holiday`, Golden does not and is billed `as_worked`. That is two conventions
 * on ONE calendar — not two calendars — and the assertions below are built so that no
 * implementation can satisfy them by giving each client a calendar of its own: there is
 * exactly one `holiday_calendar` row for 2026 and a second one is refused.
 *
 * PD-66 is the other half. A holiday converts a **work** day only. Friday 2026-05-29 is
 * inside the block and is a rest day in the eight-hour `M` patterns, so it stays `rest` and
 * contributes nothing to either quantity — while the SAME date, in the same calendar, is a
 * `public_holiday` in Golden's sixteen-hour guard pattern, which works Fridays. One date,
 * one calendar, two day kinds, decided by the pattern and never by the holiday.
 *
 * ## The divergence this file PINS (`DECISIONS.md`, «corpus findings that correct gate.md»)
 *
 * The corpus has **three** conventions, not two:
 *
 *   (a) **PH-marked** — Maint `M` + `MHD1–19`, Cementra `M`, Cementra Other `M`, GAS
 *       `M`/`GAS1`/`GAS2`.
 *   (b) **Plain rest, no PH at all** — Golden's `M`: the six days are simply absent from the
 *       pattern.
 *   (c) **Holiday-blind** — every daily-wage pattern: `K` at GAS, Cementra and Maint, `KK` at
 *       Cementra Other, and Golden's `K`, `S1` and `S2`, whose guards worked 16 h on each of
 *       25–30 May, all of it basic.
 *
 * The phase-2 model makes the internal effect binding on every pattern in the legal entity,
 * so (b) and (c) DO convert here where the corpus does not convert them. The last describe
 * asserts exactly that, with both numbers written down: Golden's guard pattern loses 96 h
 * from المطلوب that the corpus paid straight through, and Golden's `M` gets a `roster_hours`
 * of 208 h where the workbook behaves as 168 h — which matters because phase 5's
 * `rest_proration` (BR-6a) prorates rest pay against `roster_hours`. It is pinned rather
 * than hidden: `requirements.md` §9.1 lists «PH definition configurable» among the per-site
 * parameters, and phase 4 or 5 is where it lands. **A later phase that makes PH definition
 * configurable must change that describe deliberately** — it is written so the change cannot
 * happen by accident and be found in a parallel-run diff.
 *
 * ## The world, and why the holidays arrive through the API
 *
 * Three clients, one calendar. Maint, Golden and one that never answered, each with a
 * commercial contract, a site, a man and an eight-hour Fridays-off `M` for May 2026; plus
 * Golden's sixteen-hour guard pattern (case B9's `S1`) on a second man.
 *
 * Every pattern is seeded with its days as they stand BEFORE any calendar exists — the six
 * dates are ordinary work days, or a rest Friday. The calendar and its six holidays are then
 * created over HTTP and the conversion is read back out of `pattern_day`. That is the only
 * arrangement in which «the payroll effect is binding» is a claim about the system: a
 * fixture that wrote the `public_holiday` rows itself would be asserting its own seed.
 *
 * ## Where the missing-recognition warning is asserted, and why there
 *
 * `gate.md` asks for «a `warning`» and neither `RequiredHoursResponse` nor `HolidayRow` has
 * anywhere to put one. It is asserted here on the **`GET /api/holidays` list envelope**,
 * beside `rows` / `total_row_count` / `totals`: that response is what A-8 renders the
 * recognition matrix from, so an empty cell and the warning explaining it arrive together,
 * and no other response in this phase is about (holiday × commercial contract) at all. The
 * resolved value is `billing_recognition`'s own shipped default — `public_holiday =
 * recognised`, DD-8, still open with customer commercial — which the template registry
 * carries; no `rule` row is needed and none is seeded, because phase 7 owns the resolution
 * through the rules engine. Nothing is written: the default is REPORTED, and
 * `client_holiday_recognition` keeps exactly the two rows a human chose.
 *
 * Red until **P2-T07** (`/holiday-calendars`, `/holidays`, `PUT /holidays/{id}/recognition`
 * and the day-kind regeneration) and **P2-T09** (`GET /required-hours`,
 * `GET /roster-hours`). No rostering controller is registered today, so every request here
 * answers 404.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every number below is the corpus's, cross-checked against the fixture shapes by the first
// describe before a single request is made. None is an implementation's.

const YEAR = 2026
const PERIOD = MAY
const MAY_START = '2026-05-01'

/** ISO weekday of Friday — the rest day of the `M` patterns (1 = Monday … 7 = Sunday). */
const FRIDAY = 5

/**
 * The one rest day inside the block. 2026-05-29 is a Friday, blank in Cementra's roster and
 * stamped `PH` in the corpus's helper row — PD-66's own example.
 */
const REST_FRIDAY = '2026-05-29'

/** The corpus writes `PH` and never a name, so the six rows carry a generic one. */
const BLOCK_NAME_AR = 'عطلة رسمية'

/** One id for all six days; `holiday_block_shape` refuses a multi-day block without one. */
const BLOCK_ID = 'BLOCK-2026-05-25'

/** The `M` day. GAS, Cementra, Maint and Golden all write `M` as an eight-hour day. */
const M_DAY_SECONDS = 28_800

/** May 2026 has five Fridays (1, 8, 15, 22, 29), so `M` is 26 worked days of eight hours. */
const M_WORK_DAYS = 26

/**
 * 21 × 8 h = 168 h. Cementra's `M` in May 2026 — «five rest Fridays and five PH days out of
 * 31» (PD-66). المطلوب once the block converts, at Maint and at Golden alike.
 */
const M_REQUIRED_SECONDS = 604_800

/**
 * 26 × 8 h = 208 h — «the corpus is unambiguous that المطلوب is 168 and equally unambiguous
 * that the pattern would have demanded 208» (`rostering/hours.ts`). `roster_hours` after the
 * block converts, AND both quantities before it exists: nothing about the days changed
 * except their kind.
 */
const M_ROSTER_SECONDS = 748_800

/** The whole of the gap: five PH days × 8 h = 40 h. The rest Friday is not one of them. */
const M_BLOCK_SECONDS = 144_000

/** Golden's guard shift (case B9): sixteen hours, and it works Fridays. */
const GUARD_DAY_SECONDS = 57_600

/** `S1` = 16 × 16 h = 256 h for May 2026 (`gate.md` §2, case B9). */
const GUARD_ROSTER_SECONDS = 921_600

/** Six days × 16 h = 96 h — the whole block, the Friday included, all of it basic in the corpus. */
const GUARD_BLOCK_SECONDS = 345_600

/** 256 h − 96 h = 160 h. What the phase-2 model demands of a guard the corpus paid for 256. */
const GUARD_REQUIRED_SECONDS = 576_000

/**
 * What Golden's `M` behaves as in the workbook: 21 × 8 h = 168 h, in BOTH quantities, because
 * the six days are absent from the pattern rather than marked on it. Numerically equal to
 * `M_REQUIRED_SECONDS` and a different statement — the model's 208 h `roster_hours` at Golden
 * is the phase-4/5 risk `DECISIONS.md` records.
 */
const GOLDEN_M_CORPUS_ROSTER_SECONDS = 604_800

/**
 * `S1`'s ten worked days OUTSIDE the block. Crew offset 0 stands three blocks whose May part
 * is 1, 2, 10–16 and 24–30 (`cases/b/b9-sixteen-hour-shifts.spec.ts`, which owns the guard
 * cycle and its money); the last of those runs swallows the whole Eid block, so these ten
 * plus `MAY_PH_BLOCK` are the sixteen days and 16 × 16 h = 256 h.
 */
const GUARD_OTHER_DATES = [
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
] as const

/** How many live patterns carry a `public_holiday` on a converted date: all four. */
const PATTERNS_AFFECTED_ON_A_WORKDAY = 4

/** And on the rest Friday: only the guard pattern, which works Fridays (PD-66). */
const PATTERNS_AFFECTED_ON_THE_FRIDAY = 1

// ------------------------------------------------------------- shapes and responses

/** The warning surface this spec chose — see the header. */
type HolidayRecognitionWarning = {
  code: string
  holiday_id: string
  date: string
  commercial_contract_id: string
  /** The kind the default was resolved through. Phase 7 owns the resolution itself. */
  rule_kind: string
  /** DD-8's shipped default: a holiday listed in the calendar is recognised. */
  resolved_recognised: boolean
  /** DD-8 is OPEN with customer commercial — this is a default, not an answer. */
  decision: string
}

type HolidayListBody = {
  rows: HolidayRow[]
  total_row_count: number
  totals: Record<string, unknown>
  warnings: HolidayRecognitionWarning[]
}

/** One `pattern_day` row, read back raw: the day kind is the whole subject here. */
type DayRow = { date: string; day_kind: string; seconds: number }

type Recognition = {
  commercial_contract_id: string
  recognised: boolean
  billing_treatment: BillingTreatment
}

// ----------------------------------------------------------------------- the world

type ClientWorld = {
  /** The row `client_holiday_recognition` is keyed on. */
  commercialContractId: string
  siteId: string
  departmentId: string
  workPackageId: string
  /** The man on the eight-hour, Fridays-off `M`. */
  employmentContractId: string
  patternId: string
}

type World = {
  /** Maint: `recognised = true`, billed `as_holiday` — the PH-marking convention. */
  maint: ClientWorld
  /** Golden: `recognised = false`, billed `as_worked` — the plain-rest convention. */
  golden: ClientWorld
  /** The client that never answered: no recognition row for any of the six. */
  silent: ClientWorld
  /** Golden's `S1` (case B9): sixteen hours, holiday-blind in the corpus. */
  guardPatternId: string
  guardContractId: string
}

/** The eight-hour `M` as it stands BEFORE any calendar exists: 26 work days, 5 rest Fridays. */
function mMay(shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(PERIOD, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId })
}

/** `S1`'s May: sixteen worked days of sixteen hours, six of them the block, straight through. */
function guardMay(shiftTypeId: string | null): DaySpec[] {
  const worked = new Set<string>([...GUARD_OTHER_DATES, ...MAY_PH_BLOCK])
  return datesOf(PERIOD).map((date) =>
    worked.has(date)
      ? { date, day_kind: 'work' as DayKind, seconds: GUARD_DAY_SECONDS, shift_type_id: shiftTypeId }
      : { date, day_kind: 'rest' as DayKind, seconds: 0, shift_type_id: null },
  )
}

async function buildClient(
  n: number,
  codes: { client: string; site: string },
  nameAr: string,
  officeShiftId: string,
): Promise<ClientWorld> {
  const org = await seedOrgFixture({
    n,
    clientCode: codes.client,
    clientNameAr: nameAr,
    siteCode: codes.site,
  })

  const pattern = await seedPatternFixture({
    n,
    code: 'M',
    nameAr: `${nameAr} — M`,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: mMay(officeShiftId),
  })

  const contract = await seedContractFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    // FR-BIL-9: an employment contract's commercial contract is its work package's. Each
    // client here holds exactly one, so the recognition matrix has one cell per man.
    workPackageId: org.workPackageId,
  })

  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: MAY_START,
  })

  return {
    commercialContractId: org.commercialContractId,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    workPackageId: org.workPackageId,
    employmentContractId: contract.id,
    patternId: pattern.id,
  }
}

async function buildWorld(): Promise<World> {
  // `site_id` is NULL on every shift type: a catalogue entry usable by every site (spec §1.1).
  const shifts = await seedShiftTypesFixture()

  const maint = await buildClient(1, { client: 'MAINT', site: 'MAINT-01' }, 'الصيانة', shifts.officeId)
  const golden = await buildClient(2, { client: 'GOLDEN', site: 'GOLDEN-01' }, 'غولدن', shifts.officeId)
  const silent = await buildClient(
    3,
    { client: 'SILENT', site: 'SILENT-01' },
    'عميل بلا اعتراف',
    shifts.officeId,
  )

  // Golden's second pattern and second man: the holiday-blind convention, at the same site,
  // under the same commercial contract, on the same calendar. What `S1` is PAID is case B9's
  // subject and not this file's; what it demands is.
  const guardPattern = await seedPatternFixture({
    n: 4,
    code: 'S1',
    nameAr: 'غولدن — S1 حراسة ١٦ ساعة',
    siteId: golden.siteId,
    departmentId: golden.departmentId,
    days: guardMay(shifts.guardId),
  })
  const guardContract = await seedContractFixture({
    n: 4,
    siteId: golden.siteId,
    departmentId: golden.departmentId,
    workPackageId: golden.workPackageId,
  })
  await seedAssignmentFixture({
    n: 4,
    employmentContractId: guardContract.id,
    rosterPatternId: guardPattern.id,
    validFrom: MAY_START,
  })

  return { maint, golden, silent, guardPatternId: guardPattern.id, guardContractId: guardContract.id }
}

// ------------------------------------------------------------------- the endpoints

type CreatedBlock = { calendarId: string; holidays: Map<string, string> }

/** `POST /holiday-calendars` once, then `POST /holidays` six times — one row per DAY (BR-22). */
async function createBlock(agent: Agent): Promise<CreatedBlock> {
  const calendar = await agent.post('/api/holiday-calendars').send({ year: YEAR })
  expect(calendar.status, calendar.text).toBe(201)
  const calendarId = (calendar.body as HolidayCalendarRow).id

  const holidays = new Map<string, string>()
  for (const [index, date] of MAY_PH_BLOCK.entries()) {
    const response = await agent.post('/api/holidays').send({
      calendar_id: calendarId,
      date,
      name_ar: BLOCK_NAME_AR,
      block_id: BLOCK_ID,
      length_days: MAY_PH_BLOCK.length,
      day_index: index + 1,
      // «أنا ما حدّدت العطل بالسنة» (third meeting §9): no annual calendar has been delivered,
      // so no confirmation is posted — the row starts `confirmed_at IS NULL` (PD-482).
    })
    expect(response.status, response.text).toBe(201)
    holidays.set(date, (response.body as HolidayRow).id)
  }
  return { calendarId, holidays }
}

function holidayOn(block: CreatedBlock, date: string): string {
  const id = block.holidays.get(date)
  if (!id) throw new Error(`no holiday was created for ${date}`)
  return id
}

/** The A-8 matrix, posted per holiday: Golden refuses the block, Maint recognises it. */
async function setRecognitions(agent: Agent, world: World, block: CreatedBlock): Promise<void> {
  for (const date of MAY_PH_BLOCK) {
    const response = await agent.put(`/api/holidays/${holidayOn(block, date)}/recognition`).send({
      recognitions: [
        {
          commercial_contract_id: world.golden.commercialContractId,
          recognised: false,
          billing_treatment: 'as_worked',
        },
        {
          commercial_contract_id: world.maint.commercialContractId,
          recognised: true,
          billing_treatment: 'as_holiday',
        },
      ] satisfies Recognition[],
    })
    expect(response.status, response.text).toBe(200)
  }
}

async function listHolidays(agent: Agent): Promise<HolidayListBody> {
  const response = await agent.get('/api/holidays').query({ year: YEAR })
  expect(response.status, response.text).toBe(200)
  return response.body as HolidayListBody
}

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: PERIOD })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[] }
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period: PERIOD })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[] }
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

// ------------------------------------------------------------------ database reads

/** The block's six `pattern_day` rows for one pattern, in date order. */
async function blockDaysOf(patternId: string): Promise<DayRow[]> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1 AND date = ANY($2::date[])
      ORDER BY date`,
    [patternId, [...MAY_PH_BLOCK]],
  )
  return rows
}

async function countOf(sql: string, parameters: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...parameters])
  return Number(rows[0]?.count ?? '0')
}

/** What the six days are expected to be for one pattern, before or after the calendar exists. */
function expectedKinds(
  restDates: readonly string[],
  marked: DayKind,
): Array<{ date: string; day_kind: string }> {
  const rest = new Set(restDates)
  return MAY_PH_BLOCK.map((date) => ({ date, day_kind: rest.has(date) ? 'rest' : marked }))
}

function kindsOf(rows: readonly DayRow[]): Array<{ date: string; day_kind: string }> {
  return rows.map((row) => ({ date: row.date, day_kind: row.day_kind }))
}

/** Recognitions compared as a set, not as an insertion order nobody promised. */
function byContract(a: Recognition, b: Recognition): number {
  return a.commercial_contract_id.localeCompare(b.commercial_contract_id)
}

// ------------------------------------------------------------------------ the specs

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

describe('case B7 · the corpus month, before any application code runs', () => {
  // The premise. If the block were not contiguous, or the Friday not inside it, or the `M`
  // shape not 26 × 8 h, every number below would be about something else.

  it('is one contiguous six-day block, 2026-05-25 to 2026-05-30', () => {
    expect(MAY_PH_BLOCK.length, 'six days — not «block of 4» and not HOLIDAYS_2026’s five').toBe(6)
    expect([...MAY_PH_BLOCK], 'the run the May workbooks actually mark, end to end').toEqual([
      '2026-05-25',
      '2026-05-26',
      '2026-05-27',
      '2026-05-28',
      '2026-05-29',
      '2026-05-30',
    ])

    const gaps = MAY_PH_BLOCK.slice(1).map((date, index) => {
      const previous = new Date(`${MAY_PH_BLOCK[index] ?? date}T00:00:00Z`).getTime()
      return (new Date(`${date}T00:00:00Z`).getTime() - previous) / 86_400_000
    })
    expect(gaps, 'contiguous: every day of the block follows the one before it').toEqual([
      1, 1, 1, 1, 1,
    ])
  })

  it('puts a rest Friday inside the block — PD-66’s own example', () => {
    expect(isoWeekday(REST_FRIDAY), '2026-05-29 is a Friday').toBe(FRIDAY)
    expect(MAY_PH_BLOCK.includes(REST_FRIDAY), 'and it is inside the block, not beside it').toBe(true)
    expect(
      MAY_PH_BLOCK.filter((date) => isoWeekday(date) === FRIDAY).length,
      'exactly one of the six is a Friday, so the `M` patterns lose five days and not six',
    ).toBe(1)
  })

  it('holds the corpus’s two `M` numbers, 168 h and 208 h, forty hours apart', () => {
    const before = mMay(null)
    expect(
      before.filter((day) => day.day_kind === 'work').length,
      'May 2026 has five Fridays, so `M` is 26 worked days',
    ).toBe(M_WORK_DAYS)
    expect(
      requiredSecondsOf(before),
      'before a calendar exists the two quantities coincide at 26 × 8 h = 208 h',
    ).toBe(M_ROSTER_SECONDS)
    expect(rosterSecondsOf(before)).toBe(M_ROSTER_SECONDS)

    const after = applyPublicHolidays(before, MAY_PH_BLOCK)
    expect(requiredSecondsOf(after), 'المطلوب is 21 × 8 h = 168 h — Cementra’s `M`').toBe(
      M_REQUIRED_SECONDS,
    )
    expect(
      rosterSecondsOf(after),
      'and `roster_hours` is unmoved at 208 h: a PH day carries the hours the pattern demanded',
    ).toBe(M_ROSTER_SECONDS)
    expect(
      M_ROSTER_SECONDS - M_REQUIRED_SECONDS,
      'five PH days × 8 h = 40 h, and PRD-INV-22 is the statement that this gap exists at all',
    ).toBe(M_BLOCK_SECONDS)
  })

  it('holds case B9’s guard numbers, and has the guard working all six days', () => {
    const before = guardMay(null)
    expect(
      before.filter((day) => day.day_kind === 'work').length,
      '`S1` = 16 worked days at 16 h (gate.md §2, case B9)',
    ).toBe(16)
    expect(rosterSecondsOf(before), '16 × 16 h = 256 h').toBe(GUARD_ROSTER_SECONDS)

    const block = new Set<string>(MAY_PH_BLOCK)
    const blockDays = before.filter((day) => block.has(day.date))
    expect(
      blockDays.map((day) => day.day_kind),
      'the guard worked straight through the block, the Friday included — the corpus’s ' +
        'holiday-blind convention',
    ).toEqual(MAY_PH_BLOCK.map(() => 'work'))
    expect(
      blockDays.reduce((total, day) => total + day.seconds, 0),
      'six days × 16 h = 96 h, all of it basic in the workbook',
    ).toBe(GUARD_BLOCK_SECONDS)
  })
})

describe('case B7 · one calendar, one block, six days', () => {
  let agent: Agent

  beforeEach(async () => {
    // Per TEST: `test/setup.ts` truncates in a `beforeEach`, and that takes the
    // `user_account` row `asStaff()` seeds with it.
    await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('creates one 2026 calendar holding six holidays that share one block', async () => {
    const block = await createBlock(agent)

    const calendars = await agent.get('/api/holiday-calendars').query({ year: YEAR })
    expect(calendars.status, calendars.text).toBe(200)
    const body = calendars.body as { rows: HolidayCalendarRow[]; total_row_count: number }
    expect(body.total_row_count, 'ONE calendar for 2026 — B7 is two conventions on one').toBe(1)
    expect(body.rows.at(0)?.id).toBe(block.calendarId)
    expect(body.rows.at(0)?.holiday_count, 'one row per DAY of the block (BR-22)').toBe(6)
    expect(
      body.rows.at(0)?.confirmation_status,
      'the customer has not delivered the annual calendar — «أنا ما حدّدت العطل بالسنة»: the ' +
        'derived status is `unconfirmed`, with six active days in ONE block and none confirmed ' +
        '(PD-482)',
    ).toBe('unconfirmed')
    expect(body.rows.at(0)?.block_count, 'the six days share one block id, so ONE block').toBe(1)
    expect(body.rows.at(0)?.confirmed_block_count, 'and not one of them is confirmed').toBe(0)

    const { rows } = await ownerPool().query<{
      date: string
      block_id: string | null
      length_days: number
      day_index: number
    }>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date, block_id, length_days, day_index
         FROM holiday
        WHERE calendar_id = $1
        ORDER BY date`,
      [block.calendarId],
    )
    expect(
      rows.map((row) => row.date),
      'the corpus’s six days, 25 to 30 May inclusive — not «2026-05-27 block of 4»',
    ).toEqual([...MAY_PH_BLOCK])
    expect(
      rows.map((row) => row.block_id),
      'one block id across all six: a reader that groups by it finds one Eid, not six holidays',
    ).toEqual(MAY_PH_BLOCK.map(() => BLOCK_ID))
    expect(
      rows.map((row) => row.length_days),
      'every member carries the block’s length, so A-8 can say «اليوم ٢ من ٦» from one row',
    ).toEqual(MAY_PH_BLOCK.map(() => 6))
    expect(rows.map((row) => row.day_index), 'and its own place in the block, 1 through 6').toEqual([
      1, 2, 3, 4, 5, 6,
    ])
  })

  it('refuses a second 2026 calendar — the case is one calendar, not one per client', async () => {
    await createBlock(agent)

    const second = await agent.post('/api/holiday-calendars').send({ year: YEAR })
    expect(
      second.status,
      'holiday_calendar_one_per_year: a client that disagrees about a holiday gets a ' +
        'recognition row, never a calendar of its own',
    ).toBe(409)
    expect(
      await countOf('SELECT count(*)::text AS count FROM holiday_calendar WHERE year = $1', [YEAR]),
      'and nothing was created by the attempt',
    ).toBe(1)
  })
})

describe('case B7 · two recognitions on those same six holidays', () => {
  let world: World
  let agent: Agent

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('records Golden as `as_worked` and Maint as `as_holiday` on every day of the block', async () => {
    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)

    const { rows } = await ownerPool().query<{
      date: string
      commercial_contract_id: string
      recognised: boolean
      billing_treatment: string
    }>(
      `SELECT to_char(h.date, 'YYYY-MM-DD') AS date, r.commercial_contract_id,
              r.recognised, r.billing_treatment
         FROM client_holiday_recognition r
         JOIN holiday h ON h.id = r.holiday_id
        ORDER BY h.date, r.commercial_contract_id`,
    )

    expect(rows.length, 'six holidays × two contracts that answered = twelve rows').toBe(12)
    for (const date of MAY_PH_BLOCK) {
      const onThatDay = rows.filter((row) => row.date === date)
      expect(
        onThatDay.find((row) => row.commercial_contract_id === world.golden.commercialContractId),
        `${date}: Golden does not recognise the block and is billed as if it were worked`,
      ).toMatchObject({ recognised: false, billing_treatment: 'as_worked' })
      expect(
        onThatDay.find((row) => row.commercial_contract_id === world.maint.commercialContractId),
        `${date}: Maint recognises it and is billed as a holiday`,
      ).toMatchObject({ recognised: true, billing_treatment: 'as_holiday' })
    }
  })

  it('returns both conventions on the one holiday row A-8 renders', async () => {
    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)

    const holidays = await listHolidays(agent)
    expect(holidays.total_row_count, 'the six days of the block').toBe(6)

    const day = holidays.rows.find((row) => row.date === MAY_PH_BLOCK[0])
    expect(day, `${MAY_PH_BLOCK[0]} is in the list`).toBeDefined()

    const expected: Recognition[] = [
      {
        commercial_contract_id: world.golden.commercialContractId,
        recognised: false,
        billing_treatment: 'as_worked',
      },
      {
        commercial_contract_id: world.maint.commercialContractId,
        recognised: true,
        billing_treatment: 'as_holiday',
      },
    ]
    expect(
      [...(day?.recognitions ?? [])].toSorted(byContract),
      'ONE holiday carrying TWO conventions — the whole of B7 in one row, and the reason the ' +
        'case is not two calendars',
    ).toEqual(expected.toSorted(byContract))
  })
})

describe('case B7 · the payroll effect is binding on both sites', () => {
  let world: World
  let agent: Agent

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('converts the work days of BOTH sites’ patterns and leaves their seconds alone', async () => {
    // Before: ordinary work days at both clients, and the Friday already resting. This read is
    // what makes the one below an assertion about the system rather than about the seed.
    const patterns = [
      ['Maint', world.maint.patternId],
      ['Golden', world.golden.patternId],
    ] as const

    for (const [name, patternId] of patterns) {
      expect(
        kindsOf(await blockDaysOf(patternId)),
        `${name}: the six dates are ordinary work days until a calendar says otherwise`,
      ).toEqual(expectedKinds([REST_FRIDAY], 'work'))
    }

    await createBlock(agent)

    for (const [name, patternId] of patterns) {
      const after = await blockDaysOf(patternId)
      expect(
        kindsOf(after),
        `${name}: the internal payroll effect is BINDING — the calendar converts the work days ` +
          'whatever the client thinks of the holiday (FR-FRI-11)',
      ).toEqual(expectedKinds([REST_FRIDAY], 'public_holiday'))
      expect(
        after.map((row) => row.seconds),
        `${name}: a holiday change touches day_kind ONLY — a PH day carries the hours the ` +
          'pattern would have demanded',
      ).toEqual(MAY_PH_BLOCK.map((date) => (date === REST_FRIDAY ? 0 : M_DAY_SECONDS)))
    }
  })

  it('drops المطلوب to 168 h for both men and leaves roster_hours at 208 h', async () => {
    const before = await requiredHours(agent, world.maint.employmentContractId)
    expect(
      before.required.seconds,
      'before the calendar exists nothing is a holiday: 26 × 8 h = 208 h',
    ).toBe(M_ROSTER_SECONDS)

    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)

    const maintRequired = await requiredHours(agent, world.maint.employmentContractId)
    const goldenRequired = await requiredHours(agent, world.golden.employmentContractId)
    const maintRoster = await rosterHours(agent, world.maint.employmentContractId)
    const goldenRoster = await rosterHours(agent, world.golden.employmentContractId)

    expect(
      maintRequired.required.seconds,
      'Maint recognises the block, and المطلوب is 168 h because a PH day demands nothing',
    ).toBe(M_REQUIRED_SECONDS)
    expect(
      goldenRequired.required.seconds,
      'Golden does NOT recognise it — and المطلوب is the same 168 h, because the internal ' +
        'effect is not a billing option (FR-FRI-11)',
    ).toBe(M_REQUIRED_SECONDS)
    expect(
      maintRoster.roster.seconds,
      '`roster_hours` keeps the block at the days’ own hours: 208 h, BR-6a’s denominator',
    ).toBe(M_ROSTER_SECONDS)
    expect(goldenRoster.roster.seconds, 'and the same 208 h at Golden').toBe(M_ROSTER_SECONDS)

    expect(
      maintRoster.roster.seconds - maintRequired.required.seconds,
      'the two quantities are parted by the five converted days and by nothing else',
    ).toBe(M_BLOCK_SECONDS)
    expect(
      goldenRoster.roster.seconds - goldenRequired.required.seconds,
      'and by the identical 40 h at the client that refused the holiday',
    ).toBe(M_BLOCK_SECONDS)

    // The 40 h must be the holidays and not a compensating concession from somewhere else.
    expect(
      maintRequired.absence_reduction.seconds,
      'nobody is absent here — FR-ROS-4’s reduction is a different subtraction',
    ).toBe(0)
    expect(
      maintRequired.absence_source,
      'and the honest no-op says its own name instead of returning a silent zero',
    ).toBe('NoAbsences')
  })

  it('leaves the rest Friday alone in both quantities — PD-66', async () => {
    await createBlock(agent)

    const friday = (await blockDaysOf(world.maint.patternId)).find((row) => row.date === REST_FRIDAY)
    expect(friday?.day_kind, 'a holiday converts a WORK day only; a rest day stays rest').toBe('rest')
    expect(
      friday?.seconds,
      'and it carries nothing: crediting it with eight hours would inflate `roster_hours` by a ' +
        'day nobody was ever asked to work',
    ).toBe(0)

    const required = await requiredHours(agent, world.maint.employmentContractId)
    const entry = required.breakdown.find((row) => row.date === REST_FRIDAY)
    expect(entry?.day_kind, `${REST_FRIDAY} is traced as rest, inside the block`).toBe('rest')
    expect(entry?.required_seconds, 'nothing demanded of the employee').toBe(0)
    expect(
      entry?.roster_seconds,
      'and nothing demanded by the pattern — a rest day is zero in BOTH, which is what separates ' +
        'it from the converted days beside it',
    ).toBe(0)

    const converted = required.breakdown.find((row) => row.date === MAY_PH_BLOCK[0])
    expect(converted?.day_kind, '25 May, four days earlier, is a public holiday').toBe(
      'public_holiday',
    )
    expect(converted?.required_seconds, 'which demands nothing either').toBe(0)
    expect(
      converted?.roster_seconds,
      '…but still cost the pattern its eight hours. That difference is the whole of PRD-INV-22',
    ).toBe(M_DAY_SECONDS)
  })

  it('marks the same date as a holiday in one pattern and a rest day in another', async () => {
    // ONE calendar, ONE date. The `M` patterns rest on Friday 29 May and the guards work it, so
    // the day kind is decided by the PATTERN and never by the holiday.
    await createBlock(agent)

    const holidays = await listHolidays(agent)
    const byDate = new Map(holidays.rows.map((row) => [row.date, row]))

    expect(
      byDate.get('2026-05-25')?.affected_pattern_count,
      'three `M` patterns and the guard pattern all carry a public holiday on 25 May',
    ).toBe(PATTERNS_AFFECTED_ON_A_WORKDAY)
    expect(
      byDate.get(REST_FRIDAY)?.affected_pattern_count,
      'and on Friday 29 May only the guard pattern does — the `M` patterns were resting and ' +
        'PD-66 leaves them resting',
    ).toBe(PATTERNS_AFFECTED_ON_THE_FRIDAY)

    const guardFriday = (await blockDaysOf(world.guardPatternId)).find(
      (row) => row.date === REST_FRIDAY,
    )
    expect(guardFriday?.day_kind, 'the guard worked that Friday, so for him it converts').toBe(
      'public_holiday',
    )
    expect(guardFriday?.seconds, 'at the sixteen hours his pattern would have demanded').toBe(
      GUARD_DAY_SECONDS,
    )
  })

  it('does not let the recognition move `roster_hours` at all', async () => {
    const block = await createBlock(agent)

    const goldenBefore = await rosterHours(agent, world.golden.employmentContractId)
    const maintBefore = await rosterHours(agent, world.maint.employmentContractId)

    await setRecognitions(agent, world, block)

    const goldenAfter = await rosterHours(agent, world.golden.employmentContractId)
    const maintAfter = await rosterHours(agent, world.maint.employmentContractId)

    expect(
      goldenAfter.roster.seconds,
      '`roster_hours` is what the PATTERN demanded; the client’s billing preference is not part ' +
        'of it, and recording that preference cannot move it',
    ).toBe(goldenBefore.roster.seconds)
    expect(maintAfter.roster.seconds, 'nor at the client that recognised the block').toBe(
      maintBefore.roster.seconds,
    )
    expect(
      goldenAfter.roster.seconds,
      'and the two clients, on opposite recognitions, report the identical 208 h',
    ).toBe(maintAfter.roster.seconds)
    expect(goldenAfter.roster.seconds).toBe(M_ROSTER_SECONDS)
  })
})

describe('case B7 · a contract that never answered', () => {
  let world: World
  let agent: Agent

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('reports the DD-8 default for the silent contract, naming the holiday and the contract', async () => {
    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)

    const holidays = await listHolidays(agent)

    // INV-9's envelope is intact — the warnings arrive beside it, never instead of it.
    expect(holidays.total_row_count, 'the six holidays are still the rows').toBe(6)
    expect(holidays.rows.length, 'and `rows` is still `rows`').toBe(6)
    expect(typeof holidays.totals, 'and `totals` is still there (CONVENTIONS §4)').toBe('object')

    const silent = holidays.warnings.filter(
      (warning) => warning.commercial_contract_id === world.silent.commercialContractId,
    )
    expect(
      silent.map((warning) => warning.date).toSorted(),
      'one warning per day of the block for the contract that has no row for any of them',
    ).toEqual([...MAY_PH_BLOCK])

    for (const warning of silent) {
      expect(warning.code, 'a machine-readable code, as every refusal in this system has').toBe(
        'HolidayRecognitionMissing',
      )
      expect(
        warning.holiday_id,
        `${warning.date}: the warning names the HOLIDAY — A-8 renders it on that cell`,
      ).toBe(holidayOn(block, warning.date))
      expect(
        warning.rule_kind,
        'and the kind the default came from: `billing_recognition`, which phase 7 owns',
      ).toBe('billing_recognition')
      expect(
        warning.resolved_recognised,
        'DD-8’s shipped default — a holiday listed in the calendar is recognised',
      ).toBe(true)
      expect(
        warning.decision,
        'named as the open decision it is, so nobody reads the default as an answer',
      ).toBe('DD-8')
    }
  })

  it('warns about nobody who answered — a refusal is not a gap', async () => {
    // The control. A warning raised for every cell would be indistinguishable from one raised
    // for the missing cell, and would train A-8's reader to ignore all of them.
    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)

    const holidays = await listHolidays(agent)
    const answered = new Set([world.golden.commercialContractId, world.maint.commercialContractId])
    expect(
      holidays.warnings.filter((warning) => answered.has(warning.commercial_contract_id)),
      'Golden refused the block and Maint recognised it: both ANSWERED. «not recognised» is a ' +
        'decision, «no row» is silence, and only silence is a warning',
    ).toEqual([])
    expect(
      holidays.warnings.length,
      'so the six warnings are the silent contract’s six, and nothing else',
    ).toBe(6)
  })

  it('resolves the default without writing it — the row stays missing', async () => {
    const block = await createBlock(agent)
    await setRecognitions(agent, world, block)
    await listHolidays(agent)

    expect(
      await countOf(
        `SELECT count(*)::text AS count
           FROM client_holiday_recognition
          WHERE commercial_contract_id = $1`,
        [world.silent.commercialContractId],
      ),
      'the default is REPORTED, never materialised: a resolved default written as a row is ' +
        'indistinguishable from a choice somebody made, and DD-8 is still open',
    ).toBe(0)
    expect(
      await countOf('SELECT count(*)::text AS count FROM client_holiday_recognition'),
      'twelve rows, every one of them chosen by a human through PUT /holidays/{id}/recognition',
    ).toBe(12)

    const day = (await listHolidays(agent)).rows.find((row) => row.date === MAY_PH_BLOCK[0])
    expect(
      day?.recognitions.map((recognition) => recognition.commercial_contract_id).toSorted(),
      'and the holiday row carries the two stored conventions, not three',
    ).toEqual([world.golden.commercialContractId, world.maint.commercialContractId].toSorted())
  })
})

describe('case B7 · the divergence this file pins (DECISIONS.md, phase-4/5 risk)', () => {
  let world: World
  let agent: Agent

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('converts Golden’s holiday-blind guard pattern, which the corpus worked straight through', async () => {
    // Convention (c). `K` at GAS, Cementra and Maint, `KK` at Cementra Other, Golden's `K`,
    // `S1` and `S2`: every daily-wage pattern in the corpus works the block as ordinary days.
    // Golden's S1 guard worked 16 h on each of 25–30 May and every hour of it was basic.
    //
    // The phase-2 model makes the internal effect binding on every pattern in the legal
    // entity, so it converts them. THAT IS WHAT THIS ASSERTS. It is not what the corpus did.
    expect(
      kindsOf(await blockDaysOf(world.guardPatternId)),
      'the guard pattern works all six days, the Friday included, before the calendar exists',
    ).toEqual(expectedKinds([], 'work'))

    await createBlock(agent)

    expect(
      kindsOf(await blockDaysOf(world.guardPatternId)),
      'and the phase-2 model converts all six — the corpus paid them as ordinary worked days',
    ).toEqual(expectedKinds([], 'public_holiday'))

    const required = await requiredHours(agent, world.guardContractId)
    const roster = await rosterHours(agent, world.guardContractId)

    expect(
      roster.roster.seconds,
      'what the pattern demanded is unchanged: 16 × 16 h = 256 h (case B9)',
    ).toBe(GUARD_ROSTER_SECONDS)
    expect(
      required.required.seconds,
      '…while المطلوب drops to 160 h. The corpus demanded all 256 h of this guard and classified ' +
        'none of it as holiday work: the 96 h of difference is this model’s, not the workbook’s',
    ).toBe(GUARD_REQUIRED_SECONDS)
    expect(
      roster.roster.seconds - required.required.seconds,
      'six days × 16 h — the whole block, because a holiday-blind pattern rests on none of it',
    ).toBe(GUARD_BLOCK_SECONDS)
  })

  it('gives Golden’s `M` a roster_hours of 208 h where the workbook behaves as 168 h', async () => {
    // Convention (b). At Golden the six days are ABSENT from `M` — plain rest, no PH marking
    // anywhere — so the workbook's `M` is 21 worked days and BOTH its quantities are 168 h.
    // `cases/b/b9-sixteen-hour-shifts.spec.ts` seeds it that way, from the row as written, and
    // is right to: its world has no calendar in it.
    //
    // This file's Golden `M` is the shape the phase-2 model produces instead — one site-wide
    // eight-hour Fridays-off pattern, 26 work days, five of them converted by the calendar —
    // and THAT SUBSTITUTION IS THE DIVERGENCE. PD-66 is not being bent: a work day converts
    // and a rest day does not. What phase 2 does is give Golden a pattern that has work days
    // on the block at all, and `roster_hours` becomes 208 h.
    //
    // That is the number which matters downstream: phase 5's `rest_proration` (BR-6a) prorates
    // rest pay against `roster_hours`, and Golden's Over-ph branch is structurally dead in the
    // corpus (AO = 0 across all fourteen live rows) because there is nothing there to classify.
    //
    // `requirements.md` §9.1 lists «PH definition configurable» among the per-site parameters
    // and phase 4 or 5 is where it belongs. UNTIL THEN THIS IS THE BEHAVIOUR, and a phase that
    // changes it changes this test on purpose rather than finding it in a parallel-run diff.
    await createBlock(agent)

    const roster = await rosterHours(agent, world.golden.employmentContractId)
    const required = await requiredHours(agent, world.golden.employmentContractId)

    expect(
      roster.roster.seconds,
      'the phase-2 model: 26 pattern days of eight hours, five of them converted, 208 h',
    ).toBe(M_ROSTER_SECONDS)
    expect(
      roster.roster.seconds,
      'and NOT the 168 h Golden’s May workbook behaves as — the recorded phase-4/5 risk, pinned ' +
        'here so that a later phase has to change it deliberately',
    ).not.toBe(GOLDEN_M_CORPUS_ROSTER_SECONDS)
    expect(
      required.required.seconds,
      'المطلوب agrees with the workbook at 168 h: the divergence is in `roster_hours` alone, ' +
        'which is exactly the quantity BR-6a prorates against',
    ).toBe(GOLDEN_M_CORPUS_ROSTER_SECONDS)
  })

  it('applies one calendar to all three conventions at once', async () => {
    // The three conventions, in one legal entity, under one calendar, after one create:
    // PH-marked (Maint), plain rest (Golden's `M`), holiday-blind (Golden's `S1`). The model
    // gives them one answer. The corpus gave them three.
    await createBlock(agent)

    expect(
      kindsOf(await blockDaysOf(world.maint.patternId)),
      '(a) PH-marked at Maint — the only one of the three the corpus and the model agree on',
    ).toEqual(expectedKinds([REST_FRIDAY], 'public_holiday'))
    expect(
      kindsOf(await blockDaysOf(world.golden.patternId)),
      '(b) Golden’s `M`, which the corpus leaves blank across the block, converts here',
    ).toEqual(expectedKinds([REST_FRIDAY], 'public_holiday'))
    expect(
      kindsOf(await blockDaysOf(world.guardPatternId)),
      '(c) Golden’s holiday-blind guards, who worked it, convert here too',
    ).toEqual(expectedKinds([], 'public_holiday'))

    expect(
      await countOf('SELECT count(*)::text AS count FROM holiday_calendar'),
      'and all of it came from ONE calendar — B7 is two recognition conventions on one calendar, ' +
        'never a calendar per client',
    ).toBe(1)
  })
})
