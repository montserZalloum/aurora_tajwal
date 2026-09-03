import {
  DOMAIN_ERROR_CODES,
  type ErrorEnvelope,
  type PatternRow,
  type RequiredHoursResponse,
  type RosterHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  JULY,
  MAY,
  MAY_PH_BLOCK,
  applyPublicHolidays,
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
 * Case **B1** — «Same code, different meanings: M=200 (GAS) / 168 (Cementra/Maint);
 * K=8×31 / 12×27 (Golden)» · pattern scoping by site · source X05 roster tables
 * (`docs/requirements.md` line 481).
 *
 * `gate.md` §2, the row this file is named in:
 *
 *   > `M` at GAS = 200 h and `M` at Cementra/Maint = 168 h coexist; `K` = 8×31 at JPMC
 *   > and 12×27 at Golden coexist; a lookup by bare code without site + period is
 *   > rejected (`422 PatternScopeRequired`)
 *
 * ## The corpus failure
 *
 * Five workbooks, two letters. `M` names an eight-hour daily at three sites and demands
 * two hundred hours at one of them and a hundred and sixty-eight at the other two; `K`
 * names an eight-hour month at one client and a twelve-hour one at another, and the two
 * totals are seventy-six hours apart. Nothing distinguishes them but the file they were
 * read out of — which is exactly what a cross-file join on a pattern name throws away.
 * BR-14 answers it: identity is `(code, site/department, period)`, and migration 0200's
 * `roster_pattern_identity_live` is the index that says so. **A code is not a key and
 * never was.**
 *
 * So the five rows below are not five spellings of a problem to normalise away. They are
 * five legal rows, and the last `describe` in this file is the negative control that
 * shows what the index actually forbids: a SECOND `M` at the same site for the same
 * period start. Identity, not the code, is what is unique — and that is precisely what
 * makes the five coexist.
 *
 * ## The shapes, cell by cell out of the workbooks
 *
 * | pattern | month | shape | المطلوب | `roster_hours` |
 * |---|---|---|---|---|
 * | `M` @ GAS | May 2026 | 8 h, **no rest day at all**, the six-day block worked | 25 × 8 = **200 h** | 31 × 8 = **248 h** |
 * | `M` @ Cementra | May 2026 | 8 h, rest the five Fridays, **five** days converted | 21 × 8 = **168 h** | 26 × 8 = **208 h** |
 * | `M` @ Maint | May 2026 | Cementra's, cell for cell — the corpus's own `M ≡ MHD4` | **168 h** | **208 h** |
 * | `K` @ JPMC | July 2026 | 8 h on all 31 days, no rest, no PH | **248 h** | **248 h** |
 * | `K` @ Golden | May 2026 | 12 h, rest 1 · 8 · 27 · 29, holiday-blind | **324 h** | **324 h** |
 *
 * Two things in that table are load-bearing and neither is decoration.
 *
 * **Cementra converts five of the six block days, not six.** 29 May is a Friday and a
 * Friday is rest, and PD-66 says a holiday converts a `work` day only — a rest day stays
 * rest. That single day is the whole difference between GAS's PH gap and Cementra's:
 * 48 h against 40 h, and `tools/lint-money.ts`'s own header names the second of those
 * («For Cementra's `M` in May 2026 they differ by forty hours»). Crediting the 29th with
 * eight hours nobody was asked to work would inflate the denominator BR-6a prorates rest
 * pay against.
 *
 * **Golden's rest set is irregular, and Golden has no public holiday at all.** 1, 8 and
 * 29 May are Fridays; 27 May is a Wednesday; and Fridays 15 and 22 are WORKED. It is a
 * list of dates, not a weekday rule, and no rule would produce it. Golden's daily-wage
 * patterns work straight through the Eid block, which is why 324 h is both quantities at
 * once. B7 owns the marking-convention question; this file takes each row as the workbook
 * holds it and asserts what it costs.
 *
 * Every shape here is AUTHORED — `weekdayMonth()` + `applyPublicHolidays()` straight onto
 * `pattern_day`, never `POST /cycles/{id}/generate`. A generator defect must be unable to
 * make this case pass or fail; `cases/b/b3-phosphate-403-day-plan.spec.ts` owns the
 * generator.
 *
 * Red until **P2-T05** (patterns: `GET /api/patterns` and its `422`) and **P2-T09** (the
 * projections: `GET /api/required-hours`, `GET /api/roster-hours`).
 */

// ------------------------------------------------------------------ golden numbers
//
// Every one is `requirements.md` line 481's own arithmetic over the shapes above, and the
// first `describe` below re-derives all of them from the day cells before a single row is
// seeded or a single endpoint is called. None of them is an implementation's.

/** 25 work days × 8 h = 200 h. GAS rests nobody and the block takes six days away. */
const M_AT_GAS_REQUIRED = 720_000

/** 31 pattern days × 8 h = 248 h. A PH day carries the hours the pattern would have demanded. */
const M_AT_GAS_ROSTER = 892_800

/** 21 work days × 8 h = 168 h — line 481's «168 (Cementra/Maint)». */
const M_AT_CEMENTRA_REQUIRED = 604_800

/** 26 non-rest days × 8 h = 208 h: 31 days less the five rest Fridays. */
const M_AT_CEMENTRA_ROSTER = 748_800

/** 31 × 8 h = 248 h — line 481's «K = 8×31». No rest and no holiday, so both quantities. */
const K_AT_JPMC_SECONDS = 892_800

/** 27 × 12 h = 324 h — line 481's «12×27 (Golden)». Both quantities, for the same reason. */
const K_AT_GOLDEN_SECONDS = 1_166_400

/** 324 h − 248 h = 76 h. The same three letters, at two clients. */
const K_DIFFERENCE = 273_600

/** GAS's block: six 8-hour days = 48 h — FR-FRI-7's Eid lump, and six days is what makes it 48. */
const GAS_PH_GAP = 172_800

/** Cementra's block: FIVE 8-hour days = 40 h, the number `tools/lint-money.ts`'s header names. */
const CEMENTRA_PH_GAP = 144_000

/** 48 h − 40 h. One day, and PD-66 is the whole reason it is one and not zero. */
const ONE_EIGHT_HOUR_DAY = 28_800

/** May 2026 and July 2026 both have 31 days, and every contract here is live for all of them. */
const EMPLOYED_DAYS = 31

const UNIQUE_VIOLATION = '23505'

// ------------------------------------------------------------------ the day cells

/** ISO weekday. Cementra rests Fridays; Golden rests a list of dates that is not a weekday. */
const FRIDAY = 5

/** 1, 8, 15, 22, 29 May 2026 — Cementra's rest days, and the reason the block converts five. */
const MAY_FRIDAYS = ['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22', '2026-05-29'] as const

/** The five of the six block days Cementra was scheduled to work. The 29th is not among them. */
const CEMENTRA_PH_DAYS = [
  '2026-05-25',
  '2026-05-26',
  '2026-05-27',
  '2026-05-28',
  '2026-05-30',
] as const

/** The block day Cementra rests. PD-66 keeps it rest and it never becomes eight hours. */
const CEMENTRA_REST_INSIDE_THE_BLOCK = '2026-05-29'

/** Golden's rest days: three Fridays and one Wednesday. A LIST, not a rule. */
const GOLDEN_REST_DATES = ['2026-05-01', '2026-05-08', '2026-05-27', '2026-05-29'] as const

/** …and the two Fridays Golden WORKS, which is what makes the set above irregular. */
const GOLDEN_WORKED_FRIDAYS = ['2026-05-15', '2026-05-22'] as const

/** `M` at GAS: eight hours every day of May, no rest, the corpus block laid over it. */
function mAtGas(shiftTypeId: string | null): DaySpec[] {
  return applyPublicHolidays(weekdayMonth(MAY, { hours: 8, shiftTypeId }), MAY_PH_BLOCK)
}

/**
 * `M` at Cementra: eight hours, Fridays rest, the block laid over THAT shape.
 *
 * The block goes on through `applyPublicHolidays()` rather than through `weekdayMonth`'s
 * own option so that PD-66 is visible in the construction: the block is six dates, the
 * pattern converts five, and the sixth is refused a day it was never going to work.
 */
function mAtCementra(shiftTypeId: string | null): DaySpec[] {
  return applyPublicHolidays(
    weekdayMonth(MAY, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId }),
    MAY_PH_BLOCK,
  )
}

/** `M` at Maint: Cementra's, cell for cell. The corpus's own `M ≡ MHD4`. */
const mAtMaint = mAtCementra

/** `K` at JPMC, July: eight hours on all 31 days. No rest day, and no holiday in the month. */
function kAtJpmc(shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(JULY, { hours: 8, shiftTypeId })
}

/**
 * `K` at Golden, May: twelve hours, rest on four named dates, and NO `applyPublicHolidays`.
 *
 * The omission is the fact. Golden's daily-wage patterns are holiday-blind and the crews
 * work straight through the Eid block, so 324 h is المطلوب and `roster_hours` both.
 */
function kAtGolden(shiftTypeId: string | null): DaySpec[] {
  return weekdayMonth(MAY, { hours: 12, restDates: GOLDEN_REST_DATES, shiftTypeId })
}

// ----------------------------------------------------------------------- the world

type Scope = {
  siteId: string
  siteCode: string
  departmentId: string
  patternId: string
  contractId: string
}

type World = {
  /** `M` = 200 h. No rest day in the month, so the block costs it six whole days. */
  gas: Scope
  /** `M` = 168 h. Five rest Fridays, and one of them inside the block. */
  cementra: Scope
  /** `M` = 168 h. Cementra's cells exactly — and still a row of its own. */
  maint: Scope
  /** `K` = 248 h, in JULY. */
  jpmc: Scope
  /** `K` = 324 h, in May, holiday-blind. */
  golden: Scope
}

type CorpusPattern = {
  key: keyof World
  code: string
  period: string
  label: string
  requiredSeconds: number
  rosterSeconds: number
  /** `day_kind = 'work'` rows — the count المطلوب is that many hours times. */
  workDays: number
  restDays: number
  /** Where the two numbers come from, quoted into every failure message. */
  source: string
}

const CORPUS: CorpusPattern[] = [
  {
    key: 'gas',
    code: 'M',
    period: MAY,
    label: 'M at GAS, May 2026 — 200 h المطلوب against 248 h rostered',
    requiredSeconds: M_AT_GAS_REQUIRED,
    rosterSeconds: M_AT_GAS_ROSTER,
    workDays: 25,
    restDays: 0,
    source: 'requirements.md line 481 «M=200 (GAS)»: 25 work days × 8 h = 200 h, and 31 × 8 = 248 h rostered',
  },
  {
    key: 'cementra',
    code: 'M',
    period: MAY,
    label: 'M at Cementra, May 2026 — 168 h المطلوب against 208 h rostered',
    requiredSeconds: M_AT_CEMENTRA_REQUIRED,
    rosterSeconds: M_AT_CEMENTRA_ROSTER,
    workDays: 21,
    restDays: 5,
    source: 'requirements.md line 481 «168 (Cementra/Maint)»: 21 work days × 8 h = 168 h, 26 × 8 = 208 h rostered',
  },
  {
    key: 'maint',
    code: 'M',
    period: MAY,
    label: 'M at Maint, May 2026 — Cementra’s 168 h and 208 h, cell for cell',
    requiredSeconds: M_AT_CEMENTRA_REQUIRED,
    rosterSeconds: M_AT_CEMENTRA_ROSTER,
    workDays: 21,
    restDays: 5,
    source: 'requirements.md line 481 «168 (Cementra/Maint)» — the corpus’s own M ≡ MHD4',
  },
  {
    key: 'jpmc',
    code: 'K',
    period: JULY,
    label: 'K at JPMC, July 2026 — 248 h, and المطلوب equals roster_hours',
    requiredSeconds: K_AT_JPMC_SECONDS,
    rosterSeconds: K_AT_JPMC_SECONDS,
    workDays: 31,
    restDays: 0,
    source: 'requirements.md line 481 «K = 8×31»: 31 × 8 h = 248 h, no rest day and no holiday to part them',
  },
  {
    key: 'golden',
    code: 'K',
    period: MAY,
    label: 'K at Golden, May 2026 — 324 h, and المطلوب equals roster_hours',
    requiredSeconds: K_AT_GOLDEN_SECONDS,
    rosterSeconds: K_AT_GOLDEN_SECONDS,
    workDays: 27,
    restDays: 4,
    source: 'requirements.md line 481 «12×27 (Golden)»: 27 × 12 h = 324 h, holiday-blind so both quantities agree',
  },
]

/** The five sites, their `n`, and the shape each one’s row holds. */
const SITES: ReadonlyArray<{
  key: keyof World
  n: number
  code: string
  clientNameAr: string
  patternCode: string
  patternNameAr: string
  /** `null` = the eight-hour daily; the twelve-hour daily is Golden’s alone. */
  twelveHour: boolean
  days: (shiftTypeId: string | null) => DaySpec[]
}> = [
  { key: 'gas', n: 1, code: 'GAS', clientNameAr: 'الغاز', patternCode: 'M', patternNameAr: 'نمط M — الغاز', twelveHour: false, days: mAtGas },
  { key: 'cementra', n: 2, code: 'CEMENTRA', clientNameAr: 'سمنترا', patternCode: 'M', patternNameAr: 'نمط M — سمنترا', twelveHour: false, days: mAtCementra },
  { key: 'maint', n: 3, code: 'MAINT', clientNameAr: 'الصيانة', patternCode: 'M', patternNameAr: 'نمط M — الصيانة', twelveHour: false, days: mAtMaint },
  { key: 'jpmc', n: 4, code: 'JPMC', clientNameAr: 'مناجم الفوسفات', patternCode: 'K', patternNameAr: 'نمط K — البوتاس', twelveHour: false, days: kAtJpmc },
  { key: 'golden', n: 5, code: 'GOLDEN', clientNameAr: 'الذهبية', patternCode: 'K', patternNameAr: 'نمط K — الذهبية', twelveHour: true, days: kAtGolden },
]

/**
 * Five clients, five sites, five patterns, five men — one man per site on one open-ended
 * segment from before the year begins, so «a contract live all month» is true of every
 * one of them and `employed_days` is 31 everywhere.
 *
 * The shift types are seeded with NO site: `shift_type.site_id NULL` is the catalogue
 * entry usable by every site (spec §1.1), which is what a five-site world needs. The
 * patterns carry `scope_department_id = NULL`, so the ONLY column that separates the three
 * `M` rows is `scope_site_id` — and that is the claim this file exists to make.
 */
async function buildWorld(): Promise<World> {
  const shifts = await seedShiftTypesFixture()
  const world = {} as World
  let lookupsJobTitleId: string | undefined

  for (const site of SITES) {
    const org = await seedOrgFixture({
      n: site.n,
      clientCode: site.code,
      clientNameAr: site.clientNameAr,
      siteCode: site.code,
      contractCode: `CMC-${site.code}`,
    })
    lookupsJobTitleId ??= (
      await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    ).jobTitleIds[0]

    const pattern = await seedPatternFixture({
      n: site.n,
      code: site.patternCode,
      nameAr: site.patternNameAr,
      siteId: org.siteId,
      departmentId: null,
      days: site.days(site.twelveHour ? shifts.dailyId : shifts.officeId),
    })

    const contract = await seedContractFixture({
      n: site.n,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookupsJobTitleId,
    })

    await seedAssignmentFixture({
      n: site.n,
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
    })

    world[site.key] = {
      siteId: org.siteId,
      siteCode: org.siteCode,
      departmentId: org.openDepartmentId,
      patternId: pattern.id,
      contractId: contract.id,
    }
  }

  return world
}

// ------------------------------------------------------------------- the endpoints

type PatternList = { rows: PatternRow[]; total_row_count: number; totals: Record<string, unknown> }

async function listPatterns(
  agent: Agent,
  query: Record<string, string>,
): Promise<PatternList> {
  const response = await agent.get('/api/patterns').query(query)
  expect(response.status, response.text).toBe(200)
  return response.body as PatternList
}

async function requiredHours(
  agent: Agent,
  contractId: string,
  period: string,
): Promise<RequiredHoursResponse> {
  const response = await agent.get('/api/required-hours').query({ contract: contractId, period })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(
  agent: Agent,
  contractId: string,
  period: string,
): Promise<RosterHoursResponse> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

/** `(date, day_kind, seconds)` for one pattern, in date order — the cells, as stored. */
async function storedDays(
  patternId: string,
): Promise<Array<{ date: string; day_kind: string; seconds: number }>> {
  const { rows } = await ownerPool().query<{ date: string; day_kind: string; seconds: number }>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [patternId],
  )
  return rows
}

// --------------------------------------------------------------------- the shapes

describe('case B1 · the corpus shapes, before a row is seeded', () => {
  // The floor. Every number the endpoints are asked for below is re-derived here from the
  // day cells alone. Without this the two projections could agree with the goldens because
  // the SHAPE was wrong in a compensating way — a spec that asserts a total against a world
  // it never checked is asserting the total against itself.

  it('gives GAS no rest day, so the block takes six whole days out of المطلوب', () => {
    const days = mAtGas(null)

    expect(days.filter((day) => day.day_kind === 'rest'), 'GAS rests nobody in May 2026').toEqual([])
    expect(
      days.filter((day) => day.day_kind === 'public_holiday').map((day) => day.date),
      'all six days of the corpus block were scheduled work days at GAS, so all six convert',
    ).toEqual([...MAY_PH_BLOCK])
    expect(
      requiredSecondsOf(days),
      'requirements.md line 481 «M=200 (GAS)» — 25 work days × 8 h = 200 h = 720,000 s',
    ).toBe(M_AT_GAS_REQUIRED)
    expect(
      rosterSecondsOf(days),
      'a PH day carries the hours the pattern would have demanded — 31 × 8 h = 248 h',
    ).toBe(M_AT_GAS_ROSTER)
  })

  it('keeps Cementra’s Friday 29 May rest, so the block converts FIVE days and not six', () => {
    const days = mAtCementra(null)
    const rest = days.filter((day) => day.day_kind === 'rest')

    expect(rest.map((day) => day.date), 'the five Fridays of May 2026').toEqual([...MAY_FRIDAYS])
    expect(
      new Set(rest.map((day) => isoWeekday(day.date))),
      'a weekday rule, which is what makes Golden’s date list below a different thing',
    ).toEqual(new Set([FRIDAY]))
    expect(
      days.filter((day) => day.day_kind === 'public_holiday').map((day) => day.date),
      'PD-66: a holiday converts a `work` day only — 29 May is rest and stays rest',
    ).toEqual([...CEMENTRA_PH_DAYS])

    const theFriday = days.find((day) => day.date === CEMENTRA_REST_INSIDE_THE_BLOCK)
    expect(theFriday?.day_kind, '29 May is inside the block and is still rest').toBe('rest')
    expect(
      theFriday?.seconds,
      'crediting it with eight hours nobody was asked to work would inflate the denominator BR-6a prorates against',
    ).toBe(0)

    expect(
      requiredSecondsOf(days),
      'requirements.md line 481 «168 (Cementra/Maint)» — 21 work days × 8 h = 168 h = 604,800 s',
    ).toBe(M_AT_CEMENTRA_REQUIRED)
    expect(
      rosterSecondsOf(days),
      '26 non-rest days × 8 h = 208 h: the 31 days of May less the five rest Fridays',
    ).toBe(M_AT_CEMENTRA_ROSTER)
  })

  it('makes Maint’s M Cementra’s cell for cell — the corpus’s own M ≡ MHD4', () => {
    expect(
      mAtMaint(null),
      'two workbooks, one shape: identical cells are what B1 is about, not a discrepancy',
    ).toEqual(mAtCementra(null))
  })

  it('leaves JPMC’s July with no rest day and no holiday, so the two quantities coincide', () => {
    const days = kAtJpmc(null)

    expect(days.filter((day) => day.day_kind !== 'work'), 'K at JPMC rests nobody in July 2026').toEqual([])
    expect(days, 'July has 31 days and K works all of them').toHaveLength(31)
    expect(
      requiredSecondsOf(days),
      'requirements.md line 481 «K = 8×31» — 31 × 8 h = 248 h = 892,800 s',
    ).toBe(K_AT_JPMC_SECONDS)
    expect(
      rosterSecondsOf(days),
      'with no holiday in the month there is nothing for the two quantities to differ by',
    ).toBe(K_AT_JPMC_SECONDS)
  })

  it('rests Golden on a LIST of dates and works it straight through the Eid block', () => {
    const days = kAtGolden(null)

    expect(
      days.filter((day) => day.day_kind === 'rest').map((day) => day.date),
      'Golden rests 1, 8, 27 and 29 May — three Fridays and a Wednesday',
    ).toEqual([...GOLDEN_REST_DATES])
    for (const friday of GOLDEN_WORKED_FRIDAYS) {
      expect(isoWeekday(friday), `${friday} is a Friday`).toBe(FRIDAY)
      expect(
        days.find((day) => day.date === friday)?.day_kind,
        `${friday} is WORKED — the rest set is a list of dates and no weekday rule produces it`,
      ).toBe('work')
    }
    expect(
      days.filter((day) => day.day_kind === 'public_holiday'),
      'Golden’s daily-wage patterns are holiday-blind: the crews work through the block',
    ).toEqual([])
    expect(
      requiredSecondsOf(days),
      'requirements.md line 481 «12×27 (Golden)» — 27 × 12 h = 324 h = 1,166,400 s',
    ).toBe(K_AT_GOLDEN_SECONDS)
    expect(rosterSecondsOf(days), 'and with no PH day, roster_hours is the same 324 h').toBe(
      K_AT_GOLDEN_SECONDS,
    )
  })

  it('separates the two M gaps by exactly the one day PD-66 kept as rest', () => {
    const gas = mAtGas(null)
    const cementra = mAtCementra(null)

    expect(
      rosterSecondsOf(gas) - requiredSecondsOf(gas),
      'six 8-hour days = 48 h, which is FR-FRI-7’s Eid lump and what makes the block six days',
    ).toBe(GAS_PH_GAP)
    expect(
      rosterSecondsOf(cementra) - requiredSecondsOf(cementra),
      'five 8-hour days = 40 h — the number tools/lint-money.ts’s own header names for Cementra',
    ).toBe(CEMENTRA_PH_GAP)
    expect(
      GAS_PH_GAP - CEMENTRA_PH_GAP,
      'one eight-hour day: Friday 29 May, which PD-66 refuses to convert',
    ).toBe(ONE_EIGHT_HOUR_DAY)
  })

  it('puts 76 h between the two K months before anything is stored', () => {
    expect(
      K_AT_GOLDEN_SECONDS - K_AT_JPMC_SECONDS,
      'the same three letters: 8 h × 31 at JPMC and 12 h × 27 at Golden, 76 h apart',
    ).toBe(K_DIFFERENCE)
  })
})

// ------------------------------------------------------------- the rows coexist

describe('case B1 · one code, five rows, five scopes', () => {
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
    agent = (await app.asStaff()).agent
  })

  it('holds three M rows with one code, one period_start and three different sites', async () => {
    const { rows } = await ownerPool().query<{
      id: string
      scope_site_id: string
      scope_department_id: string | null
      period_start: string
      count: string
    }>(
      `SELECT id, scope_site_id, scope_department_id,
              to_char(period_start, 'YYYY-MM-DD') AS period_start,
              count(*) OVER ()::text AS count
         FROM roster_pattern
        WHERE code = 'M'
        ORDER BY scope_site_id`,
    )

    expect(
      Number(rows[0]?.count ?? '0'),
      'GAS, Cementra and Maint — three rows, and BR-14 is the statement that they may all exist',
    ).toBe(3)
    expect(
      new Set(rows.map((row) => row.period_start)),
      'the same May, so the period is not what keeps them apart',
    ).toEqual(new Set(['2026-05-01']))
    expect(
      rows.map((row) => row.scope_department_id),
      'and no department either — the ONLY column separating them is the site',
    ).toEqual([null, null, null])
    expect(
      new Set(rows.map((row) => row.scope_site_id)),
      'three sites, one per row',
    ).toEqual(new Set([world.gas.siteId, world.cementra.siteId, world.maint.siteId]))
    expect(new Set(rows.map((row) => row.id)).size, 'three rows, three ids').toBe(3)
  })

  it('returns every May pattern when nothing is scoped by site — three of them coded M', async () => {
    // The demonstration `DOMAIN_ERROR_CODES.PatternScopeRequired` is written about: a query
    // that does not name a site does not return the wrong pattern, it returns THREE, and
    // «the M pattern» is not a thing any of them is.
    const list = await listPatterns(agent, { period: MAY })

    expect(
      list.total_row_count,
      'three M rows and Golden’s K are the four patterns whose period is May 2026',
    ).toBe(4)
    expect(
      list.rows.filter((row) => row.code === 'M').map((row) => row.scope_site_id).toSorted(),
      'one M per site, and nothing in the code tells them apart',
    ).toEqual([world.gas.siteId, world.cementra.siteId, world.maint.siteId].toSorted())
    expect(
      list.rows.some((row) => row.id === world.jpmc.patternId),
      'JPMC’s K is a July row and a May query is not entitled to it',
    ).toBe(false)
  })

  it.each(CORPUS)('lists only its own row at its own site and period: $label', async (entry) => {
    const scope = world[entry.key]
    const list = await listPatterns(agent, { site: scope.siteId, period: entry.period })

    expect(
      list.total_row_count,
      `${scope.siteCode} holds exactly one pattern in ${entry.period}, and it is that site’s own`,
    ).toBe(1)
    const row = list.rows.at(0)
    expect(row?.id, `${scope.siteCode}’s own row, by id — not another site’s ${entry.code}`).toBe(
      scope.patternId,
    )
    expect(row?.code, 'the code the planner reads, which three rows share').toBe(entry.code)
    expect(row?.scope_site_id, 'scoped to this site and to no other').toBe(scope.siteId)
    expect(
      row?.period_seconds,
      `Σ of the pattern’s own days — ${entry.source}`,
    ).toBe(entry.rosterSeconds)
    // Counts per `day_kind`, and a public holiday is in NEITHER bucket: it is not a day
    // the pattern asks anybody to attend and it is not rest. GAS's 25 + 0 does not reach
    // 31 for exactly that reason, and `work_days` is the count المطلوب is that many hours
    // times — 25 × 8 h at GAS, 21 × 8 h at Cementra, 27 × 12 h at Golden.
    expect(
      row?.work_days,
      `${entry.workDays} rows of day_kind 'work' — ${entry.source}`,
    ).toBe(entry.workDays)
    expect(
      row?.rest_days,
      `${entry.restDays} rows of day_kind 'rest' — ${entry.source}`,
    ).toBe(entry.restDays)
    expect(row?.authored, 'authored from the workbook row, never generated from a cycle').toBe(true)
  })

  it('makes Maint’s M identical to Cementra’s cell for cell and still a different row', async () => {
    const cementra = await storedDays(world.cementra.patternId)
    const maint = await storedDays(world.maint.patternId)

    expect(cementra, 'a full month of cells reached pattern_day, not a truncated one').toHaveLength(31)
    expect(
      maint,
      'the corpus’s own M ≡ MHD4: two workbooks, the same 31 cells, day kind and seconds alike',
    ).toEqual(cementra)

    // …and identical is not the same as one. `FR-ROS-9`'s finder lists duplicates within
    // ONE scope and period; these two are at different sites, so nothing about them is a
    // duplicate — they are two clients' rosters that happen to agree.
    expect(
      world.maint.patternId,
      'two rows, two ids: BR-14 keys on the scope, and the scopes differ',
    ).not.toBe(world.cementra.patternId)
    expect(
      world.maint.siteId,
      'and the sites differ, which is the only reason both rows are legal',
    ).not.toBe(world.cementra.siteId)
  })

  it('gives GAS and Cementra the same code and different totals in the same month', async () => {
    const gas = await listPatterns(agent, { site: world.gas.siteId, period: MAY })
    const cementra = await listPatterns(agent, { site: world.cementra.siteId, period: MAY })

    expect(gas.rows.at(0)?.code, 'one letter').toBe('M')
    expect(cementra.rows.at(0)?.code, 'the same letter').toBe('M')
    expect(
      gas.rows.at(0)?.period_seconds,
      '248 h at GAS against 208 h at Cementra — a join on the letter alone loses 40 h a man',
    ).not.toBe(cementra.rows.at(0)?.period_seconds)
  })
})

// ---------------------------------------------------- what each row actually demands

describe('case B1 · المطلوب and roster_hours, per row', () => {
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

  it.each(CORPUS)('$label', async (entry) => {
    const scope = world[entry.key]
    const required = await requiredHours(agent, scope.contractId, entry.period)
    const roster = await rosterHours(agent, scope.contractId, entry.period)

    expect(required.employment_contract_id, 'the row is about the contract that was asked for').toBe(
      scope.contractId,
    )
    expect(required.period, `${entry.period}, and BR-14 makes the period part of the identity`).toBe(
      entry.period,
    )
    expect(
      required.required.seconds,
      `المطلوب at ${scope.siteCode}: ${entry.source}`,
    ).toBe(entry.requiredSeconds)
    expect(
      roster.roster.seconds,
      `roster_hours at ${scope.siteCode} — public holidays included at the day’s own hours: ${entry.source}`,
    ).toBe(entry.rosterSeconds)

    // Both quantities are the whole month's, not a proration of it: the man has been on
    // this pattern since before the year began and the segment is open-ended.
    expect(
      required.employed_days,
      `${entry.period} has 31 days and this contract was live for all of them`,
    ).toBe(EMPLOYED_DAYS)
    expect(roster.employed_days, 'BR-6a prorates against this denominator, and it is the same one').toBe(
      EMPLOYED_DAYS,
    )

    // The FR-ROS-4 concession is a DIFFERENT subtraction and must be zero here, or a
    // wrong walk plus a compensating reduction would read as the corpus number.
    expect(
      required.absence_reduction.seconds,
      'nothing is absent here — whatever separates the two numbers is holidays and only holidays',
    ).toBe(0)
    expect(required.absence_source, 'and the honest no-op says its own name').toBe('NoAbsences')
  })

  it('parts GAS’s two numbers by 48 h and Cementra’s by 40 h', async () => {
    const gasRequired = await requiredHours(agent, world.gas.contractId, MAY)
    const gasRoster = await rosterHours(agent, world.gas.contractId, MAY)
    const cementraRequired = await requiredHours(agent, world.cementra.contractId, MAY)
    const cementraRoster = await rosterHours(agent, world.cementra.contractId, MAY)

    expect(
      gasRoster.roster.seconds - gasRequired.required.seconds,
      'six 8-hour days = 48 h, FR-FRI-7’s Eid lump — GAS was scheduled to work all six',
    ).toBe(GAS_PH_GAP)
    expect(
      cementraRoster.roster.seconds - cementraRequired.required.seconds,
      'five 8-hour days = 40 h: Friday 29 May was rest and PD-66 leaves it rest',
    ).toBe(CEMENTRA_PH_GAP)
    expect(
      (gasRoster.roster.seconds - gasRequired.required.seconds) -
        (cementraRoster.roster.seconds - cementraRequired.required.seconds),
      'the whole difference between the two M rows’ holiday cost is one day of one Friday',
    ).toBe(ONE_EIGHT_HOUR_DAY)
  })

  it('makes Maint’s M demand exactly what Cementra’s does, from its own row', async () => {
    const cementra = await requiredHours(agent, world.cementra.contractId, MAY)
    const maint = await requiredHours(agent, world.maint.contractId, MAY)

    expect(
      maint.required.seconds,
      'requirements.md line 481 groups them for a reason: «168 (Cementra/Maint)»',
    ).toBe(cementra.required.seconds)
    expect(
      maint.required.seconds,
      'and it is 168 h — 21 work days × 8 h = 604,800 s',
    ).toBe(M_AT_CEMENTRA_REQUIRED)
    expect(
      maint.employment_contract_id,
      'two men at two clients: the agreement between the numbers is a fact about the rosters, not a shared row',
    ).not.toBe(cementra.employment_contract_id)
  })

  it('puts 76 h between the two K men — 8 h × 31 at one client, 12 h × 27 at the other', async () => {
    const jpmc = await requiredHours(agent, world.jpmc.contractId, JULY)
    const golden = await requiredHours(agent, world.golden.contractId, MAY)

    expect(
      jpmc.required.seconds,
      'requirements.md line 481 «K = 8×31»: 31 × 8 h = 248 h = 892,800 s',
    ).toBe(K_AT_JPMC_SECONDS)
    expect(
      golden.required.seconds,
      'requirements.md line 481 «12×27 (Golden)»: 27 × 12 h = 324 h = 1,166,400 s',
    ).toBe(K_AT_GOLDEN_SECONDS)
    expect(
      golden.required.seconds - jpmc.required.seconds,
      '76 h between two men whose rosters are named by the same letter',
    ).toBe(K_DIFFERENCE)
  })

  it('keeps Golden’s المطلوب and roster_hours equal straight through the Eid block', async () => {
    const required = await requiredHours(agent, world.golden.contractId, MAY)
    const roster = await rosterHours(agent, world.golden.contractId, MAY)

    expect(
      required.breakdown.filter((entry) => entry.day_kind === 'public_holiday'),
      'Golden’s May holds no public-holiday day at all — the daily-wage patterns are holiday-blind',
    ).toEqual([])
    expect(
      roster.roster.seconds - required.required.seconds,
      'nothing to exclude, so PRD-INV-22’s two quantities coincide here — and only here for a reason',
    ).toBe(0)
    for (const date of GOLDEN_WORKED_FRIDAYS) {
      const day = required.breakdown.find((entry) => entry.date === date)
      expect(day?.day_kind, `${date} is a worked Friday at Golden, not a rest day`).toBe('work')
    }
  })
})

// ------------------------------------------- a bare code, with no period, is refused

describe('case B1 · a code without a period names nothing', () => {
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

  it('answers 422 PatternScopeRequired for a lookup by bare code', async () => {
    const response = await agent.get('/api/patterns').query({ code: 'M' })

    expect(
      response.status,
      `BR-14: \`period\` is mandatory on the list query, not merely available — ${response.text}`,
    ).toBe(422)
    const envelope = response.body as ErrorEnvelope
    expect(
      envelope.code,
      'a query without a period does not return the wrong pattern — it returns A pattern, ' +
        'and nothing downstream can tell which',
    ).toBe(DOMAIN_ERROR_CODES.PatternScopeRequired)
    expect(envelope.message_ar, 'the refusal is legible in Arabic, like every other one').toBeTruthy()
    expect(envelope.trace_id, 'and it carries a trace id, like every other envelope').toBeTruthy()
  })

  it('refuses it with a site named too — the period is not made optional by scoping', async () => {
    const response = await agent.get('/api/patterns').query({ code: 'M', site: world.gas.siteId })

    expect(response.status, response.text).toBe(422)
    expect(
      (response.body as ErrorEnvelope).code,
      'KK is 248 h in May and 208 h in July at ONE Cementra department (B2) — a site is not enough',
    ).toBe(DOMAIN_ERROR_CODES.PatternScopeRequired)
  })

  it('answers the same query with a period, and the period does real work', async () => {
    // The positive control. If `period` were ignored rather than required, the refusal
    // above could be a validation accident and this pair of calls would return the same row.
    const july = await listPatterns(agent, { site: world.jpmc.siteId, period: JULY })
    const may = await listPatterns(agent, { site: world.jpmc.siteId, period: MAY })

    expect(july.total_row_count, 'JPMC’s K is a July row').toBe(1)
    expect(july.rows.at(0)?.id, 'and it is the row this site seeded').toBe(world.jpmc.patternId)
    expect(
      may.total_row_count,
      'the SAME site in May holds nothing — the period is a key column, not a filter for looks',
    ).toBe(0)
  })
})

// -------------------------------------------- the negative control: what IS unique

describe('case B1 · identity is (code, scope, period), and the index says so', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('refuses a SECOND M at the same site for the same period_start', async () => {
    // The control that makes the five rows above mean something. If nothing were unique,
    // «three M rows coexist» would be a statement about a table with no identity at all.
    await expect(
      seedPatternFixture({
        n: 11,
        code: 'M',
        nameAr: 'نمط M — الغاز (مكرر)',
        siteId: world.gas.siteId,
        departmentId: null,
        days: mAtGas(null),
      }),
      'roster_pattern_identity_live: (legal_entity, site, department, code, period_start)',
    ).rejects.toMatchObject({ code: UNIQUE_VIOLATION })
  })

  it('accepts the same M at the same site for a DIFFERENT period_start', async () => {
    // …because the period is part of the key. This is the other half of the same index and
    // the reason B2's two KKs are two rows rather than one row edited twice.
    await expect(
      seedPatternFixture({
        n: 12,
        code: 'M',
        nameAr: 'نمط M — الغاز، حزيران',
        siteId: world.gas.siteId,
        departmentId: null,
        days: weekdayMonth('2026-06', { hours: 8 }),
      }),
      'a second month is a second row, never an edit to the first (BR-14)',
    ).resolves.toMatchObject({ code: 'M', periodStart: '2026-06-01' })
  })

  it('accepts the same M at the same site and period in a DIFFERENT department', async () => {
    // The department is in the index too, under `COALESCE(scope_department_id, '')`. A
    // site-wide M and a departmental M in one May are two scopes, and the corpus has both.
    await expect(
      seedPatternFixture({
        n: 13,
        code: 'M',
        nameAr: 'نمط M — الغاز، التعبئة',
        siteId: world.gas.siteId,
        departmentId: world.gas.departmentId,
        days: mAtGas(null),
      }),
      'scope is site AND department: BR-14 identity needs both (spec §1.1)',
    ).resolves.toMatchObject({ code: 'M', departmentId: world.gas.departmentId })
  })

  it('leaves the five legal rows standing after all of it', async () => {
    const { rows } = await ownerPool().query<{ code: string; count: string }>(
      `SELECT code, count(*)::text AS count
         FROM roster_pattern
        WHERE code IN ('M', 'K')
        GROUP BY code
        ORDER BY code`,
    )
    const byCode = new Map(rows.map((row) => [row.code, Number(row.count)]))

    expect(byCode.get('K'), 'JPMC and Golden — 8 h × 31 and 12 h × 27, both legal').toBe(2)
    expect(byCode.get('M'), 'GAS, Cementra and Maint — 200 h and 168 h twice, all legal').toBe(3)
  })
})
