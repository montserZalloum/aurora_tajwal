import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type {
  AdjustKind,
  BreakdownEntry,
  ErrorEnvelope,
  RequiredHoursResponse,
  SpecialPeriodOverlapDetails,
  SpecialPeriodRow,
  SpecialPeriodScopeKind,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  applySpecialPeriod,
  type ContractSpecialPeriodBillingFace,
  type SpecialPeriodFace,
  type SpecialPeriodWindow,
} from '../../../src/operations/rostering/special-period.js'
import {
  RAMADAN_FROM,
  RAMADAN_TO,
  datesOf,
  requiredSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedSpecialPeriodFixture,
  weekdayMonth,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 — `gates/p2/special-period-window.spec.ts`:
 *
 *   «a window 2026-02-18 → 2026-03-19 at ratio 0.75 on the 12-hour pattern gives 9-hour
 *    days inside the window and 12-hour days outside, in **both** February and March;
 *    `explicit_hours = 6` on an 8-hour pattern; a window that *increases* hours works;
 *    overlapping windows for the same scope + pattern → 409; billing face: `bill_original`
 *    contract sees the unadjusted number on `face=billing` and the adjusted on
 *    `face=payroll`; the row-level `billing_*` override wins over the contract setting»
 *
 * ## The sentence the whole model turns on
 *
 *   > «رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه» (third meeting §3.2)
 *
 * PRD §3.2.3 v1.0 wrote `special_month_adjustment(month)` — the adjustment keyed to a
 * calendar month, one value per month per scope. The customer's own sentence is that the
 * period does not start when the month does. FR-ROS-5a, BR-17 and PD-9 replace the month
 * with a dated WINDOW, and this file is the arithmetic that shows why nothing smaller
 * would do: on a twelve-hour pattern with no rest days at all, February 2026 holds
 * SEVENTEEN twelve-hour days and ELEVEN nine-hour ones, and March holds NINETEEN nine-hour
 * days and TWELVE twelve-hour ones. A month-keyed row cannot express either month — not by
 * any value a planner could type. February's 303 h over 28 days is 10.82 h a day and
 * March's 315 h over 31 is 10.16 h; neither is nine, neither is twelve, and the two do not
 * agree with each other. One number per month is wrong twice, in different directions, in
 * the one month of the year the customer looks at hardest.
 *
 * ## The half-open convention (PD-64), because the row above is written the other way
 *
 * `gate.md` writes «2026-02-18 → 2026-03-19» and means the LAST COVERED DAY. The column
 * does not hold that. `special_period_adjustment.valid_to` is the FIRST EXCLUDED day, like
 * `pattern_assignment.valid_to`, like `commercial_contract.valid_to`, like every other
 * dated range in this schema (CONVENTIONS §3, PD-23): the window is
 * `[2026-02-18, 2026-03-20)` and it COVERS 19 March. R-8 renders «حتى ١٩ آذار» by
 * subtracting one from the stored bound, exactly as R-5 already does for segments, and the
 * fixture module's `RAMADAN_TO` is `2026-03-20` for the same reason. One convention with no
 * exceptions is worth more than a column whose end date reads naturally in one screen.
 *
 * Every boundary assertion below is written against that convention twice — the 19th is in
 * and the 20th is out — because an off-by-one here is not a rounding error. It is a day of
 * a man's pay, and it is a day that reads plausible in every total it appears in.
 *
 * ## The golden numbers, and where each comes from
 *
 * The ×0.75 is the ratio the corpus confirms TWICE and only twice — 12 → 9 and 8 → 6 (س7,
 * `spec.md` §2.5) — which is why the pattern under test is a twelve-hour daily and the
 * second one is an eight-hour office day. Every other mapping is seeded `unconfirmed`.
 *
 *   February 2026, 28 days: 17 × 12 h + 11 × 9 h = 204 + 99 = 303 h = 1,090,800 s
 *   March 2026, 31 days:    19 ×  9 h + 12 × 12 h = 171 + 144 = 315 h = 1,134,000 s
 *   Unadjusted:             28 × 12 h = 336 h = 1,209,600 s · 31 × 12 h = 372 h = 1,339,200 s
 *   Row-level ×0.90 billing: 19 × 10.8 h + 12 × 12 h = 738,720 + 518,400 = 1,257,120 s
 *
 * The pattern has NO rest days on purpose. A Friday in the wrong place would make every
 * total above a different number for a reason that has nothing to do with the window, and
 * «in BOTH February and March» would stop being a statement about dates.
 *
 * ## The two faces (FR-ROS-5a(c), PD-62)
 *
 * The payroll face credits the employee the reduced day as a full day. The billing face is
 * the client's: «لا دخل لي، أنا أحاسبكم على العشر ساعات». `commercial_contract`'s
 * `special_period_billing_face ∈ {accept_adjustment, bill_original}` (migration 0200, PD-62
 * — NOT the phase-1 `special_month_billing_face`, whose vocabulary is `{value, ratio}` and
 * which says which adjustment MODE a contract is written in, not whether the client accepts
 * one at all). The payroll face never consults it: what a client agreed to bill is not a
 * term of anybody's employment, and a payroll face that moved with it would pay two men
 * differently for one identical month.
 *
 * Red until **P2-T07** (`SpecialPeriodService`, `GET/POST /special-periods` and the
 * overlap refusal) and **P2-T09** (`operations/rostering/projections/*` and
 * `GET /required-hours`). Both answer 404 today.
 */

// ----------------------------------------------------------------- the two months

const FEBRUARY = '2026-02'
const MARCH = '2026-03'

/** The window's own days, as `[valid_from, valid_to)` and not as a hand-counted list. */
const FEBRUARY_IN = datesOf(FEBRUARY).filter((date) => date >= RAMADAN_FROM && date < RAMADAN_TO)
const FEBRUARY_OUT = datesOf(FEBRUARY).filter((date) => date < RAMADAN_FROM || date >= RAMADAN_TO)
const MARCH_IN = datesOf(MARCH).filter((date) => date >= RAMADAN_FROM && date < RAMADAN_TO)
const MARCH_OUT = datesOf(MARCH).filter((date) => date < RAMADAN_FROM || date >= RAMADAN_TO)

/** The pattern spans both months as ONE row, so «February differs» cannot mean «other pattern». */
const PATTERN_FROM = '2026-02-01'
const PATTERN_TO = '2026-03-31'

/** Live before the window opens and never closed: `employed_days` is the whole of each month. */
const CONTRACT_FROM = '2026-01-01'

const HOUR = 3600

// ------------------------------------------------------------------- day seconds

const TWELVE_HOURS = 12 * HOUR
const NINE_HOURS = 9 * HOUR
const EIGHT_HOURS = 8 * HOUR
const SIX_HOURS = 6 * HOUR
const TEN_HOURS = 10 * HOUR

/** ×0.90 on twelve hours = 10.8 h, written in seconds because 10.8 is not a binary float. */
const TEN_POINT_EIGHT_HOURS = 38_880

// ----------------------------------------------------------------- month seconds

/** 17 × 12 h + 11 × 9 h = 303 h. February carries two regimes and this is what they add to. */
const FEBRUARY_ADJUSTED = 1_090_800
/** 19 × 9 h + 12 × 12 h = 315 h. So does March, in the opposite order. */
const MARCH_ADJUSTED = 1_134_000
/** 28 × 12 h = 336 h — February with no window at all. */
const FEBRUARY_UNADJUSTED = 1_209_600
/** 31 × 12 h = 372 h — what «أنا أحاسبكم على العشر ساعات» is invoiced. */
const MARCH_UNADJUSTED = 1_339_200
/** 19 × 10.8 h + 12 × 12 h — the row-level billing pair's own answer for March. */
const MARCH_ROW_OVERRIDE = 1_257_120

/**
 * The eight-hour cases have no month total in the corpus, and none is invented here: these
 * two are the given day mapping (8 → 6 confirmed; 8 → 10 at the given ×1.25) laid over the
 * given nineteen-in / twelve-out partition of March, written as that arithmetic so a reader
 * can see there is no third number in it.
 */
const MARCH_EXPLICIT_SIX = 19 * SIX_HOURS + 12 * EIGHT_HOURS
const MARCH_INCREASED_TEN = 19 * TEN_HOURS + 12 * EIGHT_HOURS

// ------------------------------------------------------------------- the windows

const RAMADAN_NAME_AR = 'رمضان ٢٠٢٦'
const RAMADAN_RATIO = '0.7500'
/** The corpus's other confirmed mapping, written as a value rather than as a ratio. */
const EXPLICIT_SIX_HOURS = '6.0000'
/** FR-ROS-5a: «it may increase as well as decrease». 8 h × 1.25 = 10 h. */
const INCREASING_RATIO = '1.2500'
/** The row-level BILLING pair. No corpus number fixes it; the mechanism is what is on test. */
const BILLING_OVERRIDE_RATIO = '0.9000'

// --------------------------------------------------------------------- the world

type BillingFace = 'accept_adjustment' | 'bill_original'

type TwelveHourWorld = {
  /** The row PD-62's column lives on. */
  commercialContractId: string
  employmentContractId: string
  siteId: string
  departmentId: string
  workPackageId: string
  patternId: string
  windowId: string
  /** What `pattern_day` demands across both months before any window touches it. */
  februaryUnadjusted: number
  marchUnadjusted: number
}

type EightHourWorld = {
  employmentContractId: string
  patternId: string
  windowId: string
}

type World = {
  /** `accept_adjustment` — the column DEFAULT, never written to. Also section 1's subject. */
  accepting: TwelveHourWorld
  /** `bill_original`. «لا دخل لي، أنا أحاسبكم على العشر ساعات». */
  refusing: TwelveHourWorld
  /** An eight-hour day carrying `explicit_hours = 6`. */
  explicit: EightHourWorld
  /** An eight-hour day carrying a ratio ABOVE one. */
  increasing: EightHourWorld
  /** A site with two patterns and no employees: the overlap is about the windows table. */
  overlap: { siteId: string; patternAId: string; patternBId: string }
}

/**
 * One client, one site, one man, one twelve-hour daily across February AND March, one
 * open-ended segment and one Ramadan window over the site scoped to that pattern.
 *
 * Built per TEST and never in `beforeAll`: `api/test/setup.ts` truncates in a `beforeEach`
 * and `legal_entity` is the only table that survives it.
 */
async function buildTwelveHourWorld(
  n: number,
  billingFace: BillingFace,
  shifts: ShiftTypesFixture,
): Promise<TwelveHourWorld> {
  const org = await seedOrgFixture({ n })

  // Only the refusing client is written to. `accept_adjustment` is the column's DEFAULT
  // (migration 0200), so leaving the other row exactly as the org fixture wrote it makes
  // the default part of the assertion instead of a claim in a comment.
  if (billingFace !== 'accept_adjustment') {
    await ownerPool().query(
      'UPDATE commercial_contract SET special_period_billing_face = $2 WHERE id = $1',
      [org.commercialContractId, billingFace],
    )
  }

  const contract = await seedContractFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    // FR-BIL-9: an employment contract's commercial contract is its work package's,
    // falling back to the client's live one. This client holds exactly one, so both routes
    // name the same row and the billing face resolves whichever the walk takes.
    workPackageId: org.workPackageId,
    effectiveFrom: CONTRACT_FROM,
  })

  const february = weekdayMonth(FEBRUARY, { hours: 12, shiftTypeId: shifts.dailyId })
  const march = weekdayMonth(MARCH, { hours: 12, shiftTypeId: shifts.dailyId })

  // ONE pattern row for both months, `date_range` rather than two monthly slices. A window
  // that crosses a month boundary is the subject; two pattern rows would give a February
  // that differed from March for a second, uninteresting reason.
  const pattern = await seedPatternFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: `Y12-${n}`,
    nameAr: 'يوميات ١٢ ساعة — شباط وآذار',
    periodKind: 'date_range',
    periodStart: PATTERN_FROM,
    periodEnd: PATTERN_TO,
    days: [...february, ...march],
  })

  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: PATTERN_FROM,
  })

  const window = await seedSpecialPeriodFixture({
    n,
    scopeKind: 'site',
    scopeRef: org.siteId,
    rosterPatternId: pattern.id,
    adjustKind: 'ratio',
    adjustValue: RAMADAN_RATIO,
    nameAr: RAMADAN_NAME_AR,
  })

  return {
    commercialContractId: org.commercialContractId,
    employmentContractId: contract.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    workPackageId: org.workPackageId,
    patternId: pattern.id,
    windowId: window.id,
    februaryUnadjusted: requiredSecondsOf(february),
    marchUnadjusted: requiredSecondsOf(march),
  }
}

/**
 * An eight-hour office day for March at one client's site, with a window of its own.
 *
 * It hangs off the ACCEPTING client's site so the EXCLUDE constraint is exercised in
 * passing: three windows over one `scope_ref` on the same days, each naming a different
 * pattern, are three legal rows (`COALESCE(roster_pattern_id, '')` differs).
 */
async function buildEightHourWorld(
  n: number,
  code: string,
  window: { adjustKind: AdjustKind; adjustValue: string },
  site: { siteId: string; departmentId: string; workPackageId: string },
  shifts: ShiftTypesFixture,
): Promise<EightHourWorld> {
  const contract = await seedContractFixture({
    n,
    siteId: site.siteId,
    departmentId: site.departmentId,
    workPackageId: site.workPackageId,
    effectiveFrom: CONTRACT_FROM,
  })

  const pattern = await seedPatternFixture({
    n,
    siteId: site.siteId,
    departmentId: site.departmentId,
    code,
    nameAr: 'نهاري ٨ ساعات — آذار',
    days: weekdayMonth(MARCH, { hours: 8, shiftTypeId: shifts.officeId }),
  })

  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-03-01',
  })

  const seeded = await seedSpecialPeriodFixture({
    n,
    scopeKind: 'site',
    scopeRef: site.siteId,
    rosterPatternId: pattern.id,
    adjustKind: window.adjustKind,
    adjustValue: window.adjustValue,
    nameAr: RAMADAN_NAME_AR,
  })

  return { employmentContractId: contract.id, patternId: pattern.id, windowId: seeded.id }
}

async function buildWorld(): Promise<World> {
  // One catalogue of shift types for every site: `site_id` is NULL on each row, which is
  // what "a catalog entry usable by every site" means (spec §1.1).
  const shifts = await seedShiftTypesFixture()

  const accepting = await buildTwelveHourWorld(1, 'accept_adjustment', shifts)
  const refusing = await buildTwelveHourWorld(2, 'bill_original', shifts)

  const explicit = await buildEightHourWorld(
    3,
    'D8-VALUE',
    { adjustKind: 'explicit_hours', adjustValue: EXPLICIT_SIX_HOURS },
    accepting,
    shifts,
  )
  const increasing = await buildEightHourWorld(
    4,
    'D8-MORE',
    { adjustKind: 'ratio', adjustValue: INCREASING_RATIO },
    accepting,
    shifts,
  )

  // The overlap laboratory: its own site, two patterns, no contracts and no seeded window.
  // Every window in it is created through the API, because the refusal under test is the
  // API's `409` and not a fixture's exception.
  const third = await seedOrgFixture({ n: 3 })
  const patternA = await seedPatternFixture({
    n: 5,
    siteId: third.siteId,
    departmentId: third.openDepartmentId,
    code: 'OV-A',
    nameAr: 'نمط التداخل أ',
    days: weekdayMonth(MARCH, { hours: 12, shiftTypeId: shifts.dailyId }),
  })
  const patternB = await seedPatternFixture({
    n: 6,
    siteId: third.siteId,
    departmentId: third.openDepartmentId,
    code: 'OV-B',
    nameAr: 'نمط التداخل ب',
    days: weekdayMonth(MARCH, { hours: 12, shiftTypeId: shifts.dailyId }),
  })

  return {
    accepting,
    refusing,
    explicit,
    increasing,
    overlap: { siteId: third.siteId, patternAId: patternA.id, patternBId: patternB.id },
  }
}

// ----------------------------------------------------------------- the endpoints

async function requiredOn(
  agent: Agent,
  contractId: string,
  period: string,
  face?: 'payroll' | 'billing',
): Promise<RequiredHoursResponse> {
  const query: Record<string, string> = { contract: contractId, period }
  if (face !== undefined) query['face'] = face
  const response = await agent.get('/api/required-hours').query(query)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId}&period=${period} had no row`)
  return row
}

type WindowBody = {
  scope_kind: SpecialPeriodScopeKind
  scope_ref: string
  valid_from: string
  valid_to: string
  roster_pattern_id: string | null
  adjust_kind: AdjustKind
  adjust_value: string
  name_ar: string
}

/** A window over the overlap site, `[from, to)`, defaulting to Ramadan on pattern A. */
function windowBody(world: World, overrides: Partial<WindowBody> = {}): WindowBody {
  return {
    scope_kind: 'site',
    scope_ref: world.overlap.siteId,
    valid_from: RAMADAN_FROM,
    valid_to: RAMADAN_TO,
    roster_pattern_id: world.overlap.patternAId,
    adjust_kind: 'ratio',
    adjust_value: RAMADAN_RATIO,
    name_ar: RAMADAN_NAME_AR,
    ...overrides,
  }
}

async function listWindows(agent: Agent): Promise<SpecialPeriodRow[]> {
  const response = await agent.get('/api/special-periods')
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: SpecialPeriodRow[] }
  return body.rows
}

async function windowCount(scopeRef: string): Promise<number> {
  // Counts come back from pg as STRINGS (the INT8 type-parser override in platform/db).
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM special_period_adjustment WHERE scope_ref = $1',
    [scopeRef],
  )
  return Number(rows[0]?.count ?? '0')
}

/** The SQLSTATE a write raised, or the word `accepted` — never a thrown assertion. */
async function sqlstateOf(attempt: () => Promise<unknown>): Promise<string> {
  try {
    await attempt()
    return 'accepted'
  } catch (error) {
    return (error as { code?: string }).code ?? 'thrown without a sqlstate'
  }
}

// ------------------------------------------------------------------ the breakdown

/** The window as the breakdown must name it on a day it covers. */
function windowNamedAs(
  windowId: string,
  face: 'payroll' | 'billing',
  adjustKind: AdjustKind,
  adjustValue: string,
): NonNullable<BreakdownEntry['special_period']> {
  return { id: windowId, name_ar: RAMADAN_NAME_AR, adjust_kind: adjustKind, adjust_value: adjustValue, face }
}

const byDate = (a: BreakdownEntry, b: BreakdownEntry): number => a.date.localeCompare(b.date)

/** Every entry of the breakdown that names a window, in date order. */
function named(breakdown: readonly BreakdownEntry[]): BreakdownEntry[] {
  return breakdown.filter((entry) => entry.special_period !== null).toSorted(byDate)
}

/** Every entry that names none. */
function unnamed(breakdown: readonly BreakdownEntry[]): BreakdownEntry[] {
  return breakdown.filter((entry) => entry.special_period === null).toSorted(byDate)
}

function secondsOn(breakdown: readonly BreakdownEntry[], date: string): number | undefined {
  return breakdown.find((entry) => entry.date === date)?.required_seconds
}

/** `n` copies of one expected value — `toEqual` then names the day that broke rank. */
function repeated<T>(value: T, times: number): T[] {
  return Array.from({ length: times }, () => value)
}

// ----------------------------------------------------------------------- the specs

describe('phase-2 gate · a special period is a dated WINDOW (FR-ROS-5a, BR-17, PD-9)', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    // Fully permitted on purpose: `rostering.special_period.*` is not the subject here, and
    // a 403 arriving in the middle of a window assertion tells nobody anything useful.
    ;({ agent } = await app.asStaff())
  })

  it('keeps the pure special-period helper in conformance with the live SQL projection (PD-62, PD-64)', async () => {
    type Case = {
      label: string
      contractId: string
      windowId: string
      date: string
      baseSeconds: number
      face: SpecialPeriodFace
      billingFace: ContractSpecialPeriodBillingFace
    }
    const cases: Case[] = [
      {
        label: 'ratio payroll face',
        contractId: world.accepting.employmentContractId,
        windowId: world.accepting.windowId,
        date: '2026-03-01',
        baseSeconds: TWELVE_HOURS,
        face: 'payroll',
        billingFace: 'accept_adjustment',
      },
      {
        label: 'ratio accepted billing face',
        contractId: world.accepting.employmentContractId,
        windowId: world.accepting.windowId,
        date: '2026-03-01',
        baseSeconds: TWELVE_HOURS,
        face: 'billing',
        billingFace: 'accept_adjustment',
      },
      {
        label: 'bill-original billing face',
        contractId: world.refusing.employmentContractId,
        windowId: world.refusing.windowId,
        date: '2026-03-01',
        baseSeconds: TWELVE_HOURS,
        face: 'billing',
        billingFace: 'bill_original',
      },
      {
        label: 'explicit-hours payroll face',
        contractId: world.explicit.employmentContractId,
        windowId: world.explicit.windowId,
        date: '2026-03-01',
        baseSeconds: EIGHT_HOURS,
        face: 'payroll',
        billingFace: 'accept_adjustment',
      },
      {
        label: 'increasing ratio payroll face',
        contractId: world.increasing.employmentContractId,
        windowId: world.increasing.windowId,
        date: '2026-03-01',
        baseSeconds: EIGHT_HOURS,
        face: 'payroll',
        billingFace: 'accept_adjustment',
      },
      {
        label: 'half-open end date',
        contractId: world.accepting.employmentContractId,
        windowId: world.accepting.windowId,
        date: RAMADAN_TO,
        baseSeconds: TWELVE_HOURS,
        face: 'payroll',
        billingFace: 'accept_adjustment',
      },
    ]

    for (const fixture of cases) {
      const { rows: windows } = await ownerPool().query<SpecialPeriodWindow>(
        `SELECT id, name_ar, valid_from::text AS valid_from, valid_to::text AS valid_to,
                roster_pattern_id, adjust_kind, adjust_value::text AS adjust_value,
                billing_adjust_kind, billing_adjust_value::text AS billing_adjust_value
           FROM special_period_adjustment WHERE id = $1`,
        [fixture.windowId],
      )
      const window = windows[0] ?? null
      const pure = applySpecialPeriod(
        fixture.baseSeconds,
        fixture.date,
        window,
        fixture.face,
        fixture.billingFace,
      )
      const { rows: projectionRows } = await ownerPool().query<{
        entry: BreakdownEntry
      }>(
        `SELECT item.entry
           FROM rostering_projection_walk($1::text[], $2::text[], '{}'::jsonb) projection
           CROSS JOIN LATERAL jsonb_array_elements(projection.breakdown) AS item(entry)
          WHERE projection.face = $3 AND item.entry ->> 'date' = $4`,
        [[fixture.contractId], [MARCH], fixture.face, fixture.date],
      )
      const sql = projectionRows[0]?.entry
      expect(sql, `${fixture.label}: live SQL projection returned no date row`).toBeDefined()
      expect(
        {
          seconds: sql?.roster_seconds,
          special_period: sql?.special_period,
        },
        `${fixture.label}: TypeScript and SQL must resolve the same face and seconds`,
      ).toEqual({ seconds: pure.seconds, special_period: pure.special_period })
    }
  })

  describe('the window crosses a month boundary and both months feel it', () => {
    it('is half-open, covers 19 March, and lies over a pattern with no rest day to hide behind', () => {
      // The premise every number below rests on. Read as a CLOSED range the window would
      // take twenty days of March instead of nineteen, and each total would be wrong by one
      // three-hour reduction — a difference that reads entirely plausible in every report it
      // ever appears in. PD-64 exists to make that failure impossible to reach.
      expect(
        [RAMADAN_FROM, RAMADAN_TO],
        'Ramadan 2026 is stored `[from, to)`: `valid_to` is the FIRST EXCLUDED day, and R-8 ' +
          'renders «حتى ١٩ آذار» by subtracting one (PD-64)',
      ).toEqual(['2026-02-18', '2026-03-20'])

      expect(
        [FEBRUARY_OUT.length, FEBRUARY_IN.length],
        'February 2026: 17 days before the window opens and 11 inside it',
      ).toEqual([17, 11])
      expect(
        [MARCH_IN.length, MARCH_OUT.length],
        'March 2026: 19 days inside the window and 12 after it closes',
      ).toEqual([19, 12])
      expect(
        [FEBRUARY_IN[0], FEBRUARY_IN.at(-1), MARCH_IN[0], MARCH_IN.at(-1)],
        'the window opens on 18 February and closes after 19 March — it belongs to neither month',
      ).toEqual(['2026-02-18', '2026-02-28', '2026-03-01', '2026-03-19'])

      // And the pattern, before any window touches it. A rest day anywhere in either month
      // would move every total in this file for a reason that is not the window's.
      expect(
        [world.accepting.februaryUnadjusted, world.accepting.marchUnadjusted],
        'a twelve-hour daily with no rest days: 28 × 12 h = 336 h and 31 × 12 h = 372 h',
      ).toEqual([FEBRUARY_UNADJUSTED, MARCH_UNADJUSTED])
      expect(
        [world.refusing.februaryUnadjusted, world.refusing.marchUnadjusted],
        'and the refusing client\'s man is on the identical roster, so only the face can ' +
          'separate the two of them',
      ).toEqual([FEBRUARY_UNADJUSTED, MARCH_UNADJUSTED])
    })

    it('gives 303 h in February and 315 h in March — one calendar month, two hour regimes', async () => {
      const february = await requiredOn(agent, world.accepting.employmentContractId, FEBRUARY)
      const march = await requiredOn(agent, world.accepting.employmentContractId, MARCH)

      expect(
        february.required.seconds,
        '17 × 12 h + 11 × 9 h = 303 h. February is SEVENTEEN full days and ELEVEN reduced ' +
          'ones, and a `special_month_adjustment(month)` row has nowhere to put that',
      ).toBe(FEBRUARY_ADJUSTED)
      expect(
        march.required.seconds,
        '19 × 9 h + 12 × 12 h = 315 h. March is the same month split the other way round — ' +
          '«بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه»',
      ).toBe(MARCH_ADJUSTED)

      // The two halves of PD-9, stated as the thing a month-keyed model cannot do. Neither
      // month is the pattern's hours times anything: a single per-month value is wrong in
      // February and wrong in March, and wrong in opposite directions.
      expect(
        [february.required.seconds, march.required.seconds],
        'neither month is 28 × 9 h nor 31 × 9 h — the reduction applies to the DAYS the ' +
          'window covers and to no others',
      ).not.toEqual([28 * NINE_HOURS, 31 * NINE_HOURS])
      expect(
        [february.required.seconds, march.required.seconds],
        'and neither is the unadjusted month either, which is what a window nobody applied ' +
          'would leave behind',
      ).not.toEqual([FEBRUARY_UNADJUSTED, MARCH_UNADJUSTED])

      expect(
        [february.employed_days, march.employed_days],
        'both totals are out of a whole month: this man was employed every day of each',
      ).toEqual([28, 31])
    })

    it('names the four boundary days: 17 Feb is twelve hours and 18 Feb is nine; 19 March is nine and 20 March is twelve', async () => {
      const february = await requiredOn(agent, world.accepting.employmentContractId, FEBRUARY)
      const march = await requiredOn(agent, world.accepting.employmentContractId, MARCH)

      // Four days, four assertions, and each one is a day of a man's pay. A walk that read
      // the window as `(from, to]`, or as `[from, to]`, or that compared dates as strings in
      // the wrong direction, would fail exactly one of these four and no total anywhere else.
      expect(
        secondsOn(february.breakdown, '2026-02-17'),
        'the day BEFORE the window opens is a full twelve-hour day',
      ).toBe(TWELVE_HOURS)
      expect(
        secondsOn(february.breakdown, '2026-02-18'),
        '`valid_from` is INCLUSIVE — the first day of Ramadan is already the nine-hour day',
      ).toBe(NINE_HOURS)
      expect(
        secondsOn(march.breakdown, '2026-03-19'),
        'the last day the window covers is still nine hours: `valid_to` is 2026-03-20 and ' +
          'the 19th is inside `[from, to)`',
      ).toBe(NINE_HOURS)
      expect(
        secondsOn(march.breakdown, '2026-03-20'),
        '`valid_to` is the FIRST EXCLUDED day, so the 20th is back to twelve. Reading the ' +
          'gate row\'s «→ 2026-03-19» as the stored bound would take a nine-hour day off this ' +
          'man and add one nobody worked to the 19th',
      ).toBe(TWELVE_HOURS)

      // The same four days named by the trace rather than by their seconds, because a
      // breakdown that reduced the hours without saying why is a number R-7 cannot explain.
      expect(
        [
          february.breakdown.find((entry) => entry.date === '2026-02-17')?.special_period,
          march.breakdown.find((entry) => entry.date === '2026-03-20')?.special_period,
        ],
        'neither day outside the window carries a window at all',
      ).toEqual([null, null])
      expect(
        [
          february.breakdown.find((entry) => entry.date === '2026-02-18')?.special_period?.id,
          march.breakdown.find((entry) => entry.date === '2026-03-19')?.special_period?.id,
        ],
        'and both days inside it name the one window that reduced them',
      ).toEqual([world.accepting.windowId, world.accepting.windowId])
    })

    it('names the window in the breakdown on every covered day of BOTH months and on no other', async () => {
      const february = await requiredOn(agent, world.accepting.employmentContractId, FEBRUARY)
      const march = await requiredOn(agent, world.accepting.employmentContractId, MARCH)

      // The floor. A breakdown that lost days, or that stopped at the window's edge, would
      // let every partition below pass over a set of two entries.
      expect(
        february.breakdown.map((entry) => entry.date).toSorted(),
        'one entry per employed date — all 28 days of February',
      ).toEqual(datesOf(FEBRUARY))
      expect(
        march.breakdown.map((entry) => entry.date).toSorted(),
        'and all 31 of March, which is also the projection\'s 31-entry cap exactly (spec §7)',
      ).toEqual(datesOf(MARCH))

      expect(
        named(february.breakdown).map((entry) => entry.date),
        'February\'s eleven covered days are 18–28 and they are named',
      ).toEqual(FEBRUARY_IN)
      expect(
        unnamed(february.breakdown).map((entry) => entry.date),
        'and its seventeen uncovered days are not — a trace that named 17 February would be ' +
          'explaining a reduction that never happened',
      ).toEqual(FEBRUARY_OUT)
      expect(
        named(march.breakdown).map((entry) => entry.date),
        'March\'s nineteen covered days are 1–19',
      ).toEqual(MARCH_IN)
      expect(
        unnamed(march.breakdown).map((entry) => entry.date),
        'and 20–31 carry nothing',
      ).toEqual(MARCH_OUT)

      const namedWindow = windowNamedAs(world.accepting.windowId, 'payroll', 'ratio', RAMADAN_RATIO)
      expect(
        named(february.breakdown).map((entry) => entry.special_period),
        'each covered day carries the window\'s id, its name, its (kind, value) and the FACE ' +
          'it was resolved on — R-7 renders this through <WhyThisNumber> and the face switch ' +
          'is unreadable without the last field',
      ).toEqual(repeated(namedWindow, 11))
      expect(
        named(march.breakdown).map((entry) => entry.special_period),
        'and the SAME window row is named in the other month: one window, two months, which ' +
          'is the whole of PD-9',
      ).toEqual(repeated(namedWindow, 19))

      expect(
        named(february.breakdown).map((entry) => entry.required_seconds),
        '12 h × 0.75 = 9 h on each of February\'s eleven covered days',
      ).toEqual(repeated(NINE_HOURS, 11))
      expect(
        unnamed(february.breakdown).map((entry) => entry.required_seconds),
        'and a full twelve-hour day on each of the seventeen before it',
      ).toEqual(repeated(TWELVE_HOURS, 17))
      expect(
        named(march.breakdown).map((entry) => entry.required_seconds),
        'nine hours on each of March\'s nineteen',
      ).toEqual(repeated(NINE_HOURS, 19))
      expect(
        unnamed(march.breakdown).map((entry) => entry.required_seconds),
        'and twelve on each of the twelve after it',
      ).toEqual(repeated(TWELVE_HOURS, 12))

      // The trace adds up to the number it is the trace of. Without this, every partition
      // above could hold while the total came from somewhere else entirely.
      expect(
        february.breakdown.reduce((total, entry) => total + entry.required_seconds, 0),
        'February\'s breakdown adds to February\'s 303 h',
      ).toBe(FEBRUARY_ADJUSTED)
      expect(
        march.breakdown.reduce((total, entry) => total + entry.required_seconds, 0),
        'and March\'s to 315 h',
      ).toBe(MARCH_ADJUSTED)
    })

    it('reports the window as touching both months, and keeps its stored bound exclusive', async () => {
      const rows = await listWindows(agent)
      const ramadan = rows.find((row) => row.id === world.accepting.windowId)

      expect(ramadan, 'the seeded window is listed').toBeDefined()
      expect(
        [ramadan?.valid_from, ramadan?.valid_to],
        'the API returns the STORED half-open bound, unshifted. R-8 subtracts one to render ' +
          'the inclusive last day; an API that pre-subtracted would make every round trip ' +
          'through the screen shorten the window by a day (PD-64)',
      ).toEqual([RAMADAN_FROM, RAMADAN_TO])
      expect(ramadan?.roster_pattern_name_ar).toBe('يوميات ١٢ ساعة — شباط وآذار')
      expect(
        ramadan?.periods_touched,
        'R-8\'s month strip: ONE window row touching two periods is the shape a ' +
          '`special_month_adjustment(month)` row cannot have',
      ).toEqual([FEBRUARY, MARCH])
    })
  })

  describe('the adjustment is a value or a ratio, and it may increase', () => {
    it('gives six-hour days inside the window on an eight-hour pattern (explicit_hours = 6)', async () => {
      const march = await requiredOn(agent, world.explicit.employmentContractId, MARCH)

      expect(
        named(march.breakdown).map((entry) => entry.required_seconds),
        '`explicit_hours` is a VALUE, not a factor: 6 h × 3600 on each covered day. 8 → 6 is ' +
          'the corpus\'s other confirmed mapping (س7), and it is the same reduction ×0.75 ' +
          'would have produced — which is exactly why both spellings have to be supported ' +
          'and neither may be inferred from the other',
      ).toEqual(repeated(SIX_HOURS, 19))
      expect(
        unnamed(march.breakdown).map((entry) => entry.required_seconds),
        'and the twelve days after the window are the full eight-hour office day',
      ).toEqual(repeated(EIGHT_HOURS, 12))

      expect(
        named(march.breakdown).map((entry) => entry.special_period),
        'the trace records the kind and the value as stored — `6.0000`, not a ratio somebody ' +
          'back-computed from the day it produced',
      ).toEqual(
        repeated(
          windowNamedAs(world.explicit.windowId, 'payroll', 'explicit_hours', EXPLICIT_SIX_HOURS),
          19,
        ),
      )

      expect(
        march.required.seconds,
        '19 × 6 h + 12 × 8 h — the confirmed 8 → 6 mapping over the window\'s own nineteen days',
      ).toBe(MARCH_EXPLICIT_SIX)
      expect(
        march.required.seconds,
        'and it is not the unadjusted month, which is what an `explicit_hours` branch nobody ' +
          'wrote would leave behind',
      ).not.toBe(31 * EIGHT_HOURS)
    })

    it('gives ten-hour days inside the window on an eight-hour pattern (ratio 1.2500)', async () => {
      const march = await requiredOn(agent, world.increasing.employmentContractId, MARCH)

      expect(
        named(march.breakdown).map((entry) => entry.required_seconds),
        'FR-ROS-5a: «it may increase as well as decrease». 8 h × 1.25 = 10 h. A model that ' +
          'only ever reduced would be a Ramadan feature wearing a general name, and BR-17 ' +
          'is about ANY period — a shutdown, a surge, a client\'s own busy season',
      ).toEqual(repeated(TEN_HOURS, 19))
      expect(
        unnamed(march.breakdown).map((entry) => entry.required_seconds),
        'outside it the day is the pattern\'s own eight hours, unchanged',
      ).toEqual(repeated(EIGHT_HOURS, 12))

      expect(
        march.required.seconds,
        '19 × 10 h + 12 × 8 h: the month is LARGER than the roster demanded, and المطلوب says so',
      ).toBe(MARCH_INCREASED_TEN)
      expect(
        march.required.seconds,
        'strictly larger — a clamp at the pattern\'s own hours would pass every assertion ' +
          'above about the covered days and silently cap this one',
      ).toBeGreaterThan(31 * EIGHT_HOURS)
    })

    it('keeps the three windows over one site apart by the pattern each names', async () => {
      // The premise of the two cases above, and the reason they can share a site: the
      // EXCLUDE keys on `COALESCE(roster_pattern_id, '')`, so three windows over one
      // `scope_ref` on the same days are three legal rows when each names a different
      // pattern — and each employee's day is adjusted by his own.
      const march = await requiredOn(agent, world.accepting.employmentContractId, MARCH)
      expect(
        march.required.seconds,
        'the twelve-hour man\'s March is still 315 h: the eight-hour windows over the same ' +
          'site and the same days did not reach his pattern',
      ).toBe(MARCH_ADJUSTED)
      expect(
        named(march.breakdown).map((entry) => entry.special_period?.id),
        'and exactly one window is named on each of his covered days — «EXCLUDE guarantees ' +
          'at most one» (spec §2.4) is what `apply_special_period` is allowed to assume',
      ).toEqual(repeated(world.accepting.windowId, 19))
    })
  })

  describe('at most one window per day — an overlap is refused', () => {
    it('refuses a second window over the same scope, the same pattern and one shared day', async () => {
      const first = await agent.post('/api/special-periods').send(windowBody(world))
      expect(first.status, first.text).toBe(201)

      // `[2026-03-01, 2026-04-01)` shares 1–19 March with `[2026-02-18, 2026-03-20)`. Not a
      // duplicate — a partial overlap, which is the shape a second planner actually creates.
      const second = await agent.post('/api/special-periods').send(
        windowBody(world, {
          valid_from: '2026-03-01',
          valid_to: '2026-04-01',
          name_ar: 'نافذة ثانية متداخلة',
        }),
      )

      expect(second.status, second.text).toBe(409)
      const envelope = second.body as ErrorEnvelope
      expect(
        envelope.code,
        'spec §2.4 resolves AT MOST ONE window per day, and `apply_special_period` has no ' +
          'tie-break because it is never allowed to need one',
      ).toBe(DOMAIN_ERROR_CODES.SpecialPeriodOverlap)

      const details = envelope.details as unknown as SpecialPeriodOverlapDetails | undefined
      expect(
        details?.conflicting_window?.id,
        'the refusal NAMES the window it collided with. «Overlap» on its own tells a planner ' +
          'his window failed and not what already owns those days',
      ).toBe((first.body as SpecialPeriodRow).id)
      expect(
        [details?.conflicting_window?.valid_from, details?.conflicting_window?.valid_to],
        'with the days it owns, so R-8 can draw the collision instead of describing it',
      ).toEqual([RAMADAN_FROM, RAMADAN_TO])

      expect(
        await windowCount(world.overlap.siteId),
        'and the refused window was not written: a 409 that still inserted would leave two ' +
          'rows in force and a projection that quietly picked one',
      ).toBe(1)
    })

    it('accepts the same days on a DIFFERENT pattern', async () => {
      const onA = await agent.post('/api/special-periods').send(windowBody(world))
      expect(onA.status, onA.text).toBe(201)

      const onB = await agent
        .post('/api/special-periods')
        .send(windowBody(world, { roster_pattern_id: world.overlap.patternBId }))
      expect(
        onB.status,
        `${onB.text} — a twelve-hour crew and an eight-hour crew on one site keep different ` +
          'Ramadans, and BR-17 is per pattern (or every pattern in scope), never per site',
      ).toBe(201)

      expect(
        await windowCount(world.overlap.siteId),
        'two windows, same scope, same days, two patterns — both live',
      ).toBe(2)
    })

    it('accepts a window that begins on the first EXCLUDED day of another', async () => {
      const ramadan = await agent.post('/api/special-periods').send(windowBody(world))
      expect(ramadan.status, ramadan.text).toBe(201)

      // The half-open convention, asserted from the constraint's side. `[2026-03-20, …)`
      // starts on the day `[…, 2026-03-20)` stops covering, so the two are ADJACENT and not
      // overlapping — exactly as `inv-03` asserts for `[1st, 16th)` + `[16th, ∞)`. A `'[]'`
      // range, which spec §1.4 wrote before PD-64 corrected it, would refuse this.
      const after = await agent.post('/api/special-periods').send(
        windowBody(world, {
          valid_from: RAMADAN_TO,
          valid_to: '2026-04-20',
          name_ar: 'شوال ٢٠٢٦',
        }),
      )
      expect(
        after.status,
        `${after.text} — 2026-03-20 belongs to the second window and to no part of the first`,
      ).toBe(201)

      expect(
        await windowCount(world.overlap.siteId),
        'two adjacent windows over one pattern, sharing no day',
      ).toBe(2)
    })

    it('refuses an all-patterns window over days a per-pattern window already claims', async () => {
      const perPattern = await agent.post('/api/special-periods').send(windowBody(world))
      expect(perPattern.status, perPattern.text).toBe(201)

      // `roster_pattern_id: null` means EVERY pattern in scope, so it claims pattern A's days
      // too. Two windows are then in force on one of A's days, and spec §2.4's walk has no
      // tie-break — it resolves "the window in force on that day" and there are two.
      //
      // Note for P2-T07: the EXCLUDE alone does NOT produce this refusal. It compares
      // `COALESCE(roster_pattern_id, '')`, so `''` and the pattern's id are simply different
      // keys and the two rows do not collide in Postgres. Migration 0200's comment on the
      // column claims otherwise. The refusal has to be enforced in the service, over the
      // scope's whole window set, or the constraint has to change — and until one of the two
      // happens this row is the only thing standing between the projection and an
      // ambiguity it is written to assume away.
      const allPatterns = await agent
        .post('/api/special-periods')
        .send(windowBody(world, { roster_pattern_id: null, name_ar: 'كل الأنماط' }))

      expect(allPatterns.status, allPatterns.text).toBe(409)
      expect(
        (allPatterns.body as ErrorEnvelope).code,
        'an all-patterns window and a per-pattern window over the same days both claim that ' +
          'pattern\'s days, and «at most one» is a property of the DAY, not of the row',
      ).toBe(DOMAIN_ERROR_CODES.SpecialPeriodOverlap)

      expect(
        await windowCount(world.overlap.siteId),
        'nothing was written',
      ).toBe(1)

      // …and the collision is symmetric. An all-patterns window created FIRST must refuse the
      // per-pattern one just the same, or the outcome depends on the order two planners
      // happened to type in.
      const conflicting = await agent.post('/api/special-periods').send(
        windowBody(world, {
          scope_ref: world.refusing.siteId,
          roster_pattern_id: null,
          name_ar: 'كل الأنماط',
        }),
      )
      expect(
        conflicting.status,
        `${conflicting.text} — this site already carries a per-pattern Ramadan window ` +
          '(seeded), so the all-patterns row arriving second is the one refused',
      ).toBe(409)
      expect((conflicting.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.SpecialPeriodOverlap)
    })

    it('is refused by the database too, so the 409 is a translation and not a guess', async () => {
      // The positive control for the API refusal above: the EXCLUDE fires on a write that
      // never goes near the service. Without this, a `409` produced by a hand-written
      // lookup would satisfy every assertion in this describe while two overlapping rows
      // stayed insertable by any other path — a seed, a migration, a repair script.
      const state = await sqlstateOf(() =>
        seedSpecialPeriodFixture({
          n: 9,
          scopeKind: 'site',
          scopeRef: world.accepting.siteId,
          rosterPatternId: world.accepting.patternId,
          validFrom: '2026-03-01',
          validTo: '2026-04-01',
          nameAr: 'نافذة ثانية متداخلة',
        }),
      )
      expect(
        state,
        'same scope_kind, same scope_ref, same pattern, shared days — `23P01`, the EXCLUDE ' +
          'USING gist violation. PRD-INV-3\'s sibling for windows',
      ).toBe('23P01')

      expect(
        await windowCount(world.accepting.siteId),
        'the accepting site keeps the three windows it was built with — one twelve-hour and ' +
          'two eight-hour, each naming its own pattern',
      ).toBe(3)
    })
  })

  describe('the two faces of the window (FR-ROS-5a(c), PD-62)', () => {
    it('records the two contract settings, one of them by never being written to', async () => {
      const { rows } = await ownerPool().query<{ id: string; face: string }>(
        `SELECT id, special_period_billing_face AS face
           FROM commercial_contract
          WHERE id = ANY($1::text[])`,
        [[world.accepting.commercialContractId, world.refusing.commercialContractId]],
      )
      const faces = new Map(rows.map((row) => [row.id, row.face]))

      expect(
        faces.get(world.accepting.commercialContractId),
        'PD-62: `accept_adjustment` is the column DEFAULT — this row was never written to, ' +
          'and a client who said nothing accepts the roster his contractor keeps',
      ).toBe('accept_adjustment')
      expect(
        faces.get(world.refusing.commercialContractId),
        'and this one refuses the reduction: «لا دخل لي، أنا أحاسبكم على العشر ساعات»',
      ).toBe('bill_original')
    })

    it('bills a `bill_original` client the unadjusted March and credits his employee the adjusted one', async () => {
      const billing = await requiredOn(agent, world.refusing.employmentContractId, MARCH, 'billing')
      const payroll = await requiredOn(agent, world.refusing.employmentContractId, MARCH, 'payroll')

      expect(
        billing.required.seconds,
        '`bill_original` drops the adjustment on the BILLING face only: the invoice is for ' +
          'the 31 × 12 h the client bought',
      ).toBe(MARCH_UNADJUSTED)
      expect(
        payroll.required.seconds,
        'and the payroll face is the same 315 h everybody else gets. What a client agreed to ' +
          'bill is not a term of anybody\'s employment',
      ).toBe(MARCH_ADJUSTED)
      expect(
        [billing.face, payroll.face],
        'each answer says which face produced it — a reader cannot otherwise tell which of ' +
          'the two numbers he is holding',
      ).toEqual(['billing', 'payroll'])

      // FR-ROS-5a(d): the gap is not a discrepancy to reconcile away. It is a quantity phase 7
      // posts as its own profitability line, and it exists only because both faces are
      // computable from one walk. 19 days × 3 h = 57 h.
      expect(
        billing.required.seconds - payroll.required.seconds,
        'the face gap for this contract is the nineteen covered days × 3 h — hours the client ' +
          'pays for and no employee was credited',
      ).toBe(19 * (TWELVE_HOURS - NINE_HOURS))

      // February too. A billing face that only knew about March would be a month-keyed
      // implementation wearing the window's interface.
      const february = await requiredOn(agent, world.refusing.employmentContractId, FEBRUARY, 'billing')
      expect(
        february.required.seconds,
        'February is billed unadjusted as well — 28 × 12 h = 336 h — because the face is a ' +
          'property of the WINDOW\'s resolution and the window covers both months',
      ).toBe(FEBRUARY_UNADJUSTED)
    })

    it('gives an `accept_adjustment` client the adjusted number on both faces', async () => {
      const billing = await requiredOn(agent, world.accepting.employmentContractId, MARCH, 'billing')
      const payroll = await requiredOn(agent, world.accepting.employmentContractId, MARCH, 'payroll')

      expect(
        [billing.required.seconds, payroll.required.seconds],
        'a client who accepts the reduction is invoiced the reduced month: the billing face ' +
          'falls through to the window\'s own (kind, value) and both faces answer 315 h',
      ).toEqual([MARCH_ADJUSTED, MARCH_ADJUSTED])

      expect(
        named(billing.breakdown).map((entry) => entry.special_period),
        'and the trace records that it was resolved on the BILLING face at the same ×0.75 — ' +
          'the number coincides, the resolution did not, and R-7\'s face switch has to be ' +
          'able to say so',
      ).toEqual(
        repeated(windowNamedAs(world.accepting.windowId, 'billing', 'ratio', RAMADAN_RATIO), 19),
      )

      // The default, which is the employee's face and not the invoice's.
      const defaulted = await requiredOn(agent, world.refusing.employmentContractId, MARCH)
      expect(
        [defaulted.face, defaulted.required.seconds],
        'omitting `face` answers the payroll face even for the client who refuses the ' +
          'reduction — a caller who does not know about faces must not be handed an invoice',
      ).toEqual(['payroll', MARCH_ADJUSTED])
    })

    it('lets the row-level billing_* pair beat the contract setting, on the billing face only', async () => {
      // spec §2.4: `w.billing_* ?? (contract.special_period_billing_face = bill_original ?
      // none : (w.adjust_kind, w.adjust_value))`. The pair on the ROW is consulted FIRST, so
      // one negotiated window overrides the standing arrangement without rewriting a contract.
      await ownerPool().query(
        `UPDATE special_period_adjustment
            SET billing_adjust_kind = 'ratio', billing_adjust_value = $2::numeric
          WHERE id = $1`,
        [world.refusing.windowId, BILLING_OVERRIDE_RATIO],
      )

      const billing = await requiredOn(agent, world.refusing.employmentContractId, MARCH, 'billing')
      expect(
        billing.required.seconds,
        '19 × 10.8 h + 12 × 12 h = 1,257,120 s: the window\'s own billing pair wins over ' +
          '`bill_original`, which on its own would have billed the full 372 h',
      ).toBe(MARCH_ROW_OVERRIDE)
      expect(
        billing.required.seconds,
        'and the contract setting is not quietly still in force',
      ).not.toBe(MARCH_UNADJUSTED)
      expect(
        billing.required.seconds,
        'nor did the override collapse into the payroll face\'s ×0.75',
      ).not.toBe(MARCH_ADJUSTED)

      const payroll = await requiredOn(agent, world.refusing.employmentContractId, MARCH, 'payroll')
      expect(
        payroll.required.seconds,
        'the pair is a BILLING override: the employee is still credited the ×0.75 the roster ' +
          'actually ran on, and the payroll face never asks what the client agreed to',
      ).toBe(MARCH_ADJUSTED)

      expect(
        named(billing.breakdown).map((entry) => entry.special_period),
        'every covered day names the ×0.90 the billing face RESOLVED, not the ×0.75 the ' +
          'payroll face ran on — a trace that showed the stored `adjust_value` on both faces ' +
          'would leave R-7 unable to explain a total it is displaying',
      ).toEqual(
        repeated(
          windowNamedAs(world.refusing.windowId, 'billing', 'ratio', BILLING_OVERRIDE_RATIO),
          19,
        ),
      )
      expect(
        named(billing.breakdown).map((entry) => entry.required_seconds),
        '10.8 h on each of the nineteen covered days',
      ).toEqual(repeated(TEN_POINT_EIGHT_HOURS, 19))
      expect(
        unnamed(billing.breakdown).map((entry) => entry.required_seconds),
        'and the twelve uncovered days are untouched by any of it',
      ).toEqual(repeated(TWELVE_HOURS, 12))

      const untouched = await requiredOn(agent, world.accepting.employmentContractId, MARCH, 'billing')
      expect(
        untouched.required.seconds,
        'the override reached ONE window over ONE site — the other client\'s month did not move',
      ).toBe(MARCH_ADJUSTED)
    })
  })

  describe('proposed-month governance (classification freshness, 30 Sep 2026)', () => {
    it('refuses create and update over an affected proposed month without writes, then allows both after withdrawal', async () => {
      const period = await seedAccountingPeriodFixture({
        departmentId: world.accepting.departmentId,
        yearMonth: MARCH,
        status: 'proposed',
      })
      const createBody = windowBody(world, {
        scope_ref: world.accepting.siteId,
        roster_pattern_id: world.explicit.patternId,
        valid_from: '2026-03-23',
        valid_to: '2026-03-25',
        name_ar: 'نافذة مفتوحة بعد اقتراح الإقفال',
      })
      const updateBody = { ...createBody, valid_from: '2026-03-26', valid_to: '2026-03-28' }
      const beforeCount = await windowCount(world.accepting.siteId)
      const beforeWindow = await agent.get(`/api/special-periods/${world.explicit.windowId}`)
      expect(beforeWindow.status, beforeWindow.text).toBe(200)

      const createRefusal = await agent.post('/api/special-periods').send(createBody)
      expect(createRefusal.status, createRefusal.text).toBe(409)
      expect((createRefusal.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)

      const updateRefusal = await agent.put(`/api/special-periods/${world.explicit.windowId}`).send(updateBody)
      expect(updateRefusal.status, updateRefusal.text).toBe(409)
      expect((updateRefusal.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)
      expect(await windowCount(world.accepting.siteId), 'neither refused write inserted a window').toBe(beforeCount)
      const unchanged = await agent.get(`/api/special-periods/${world.explicit.windowId}`)
      expect(unchanged.body).toMatchObject({
        valid_from: (beforeWindow.body as SpecialPeriodRow).valid_from,
        valid_to: (beforeWindow.body as SpecialPeriodRow).valid_to,
        name_ar: (beforeWindow.body as SpecialPeriodRow).name_ar,
      })

      const withdrawn = await agent
        .post(`/api/payroll/periods/${period.id}/withdraw-close`)
        .set('Idempotency-Key', 'special-period-proposed-withdraw')
        .send({ note: 'سحب الاقتراح قبل تعديل نافذة الفترة الخاصة' })
      expect(withdrawn.status, withdrawn.text).toBe(200)

      const created = await agent.post('/api/special-periods').send(createBody)
      expect(created.status, created.text).toBe(201)
      const updated = await agent.put(`/api/special-periods/${world.explicit.windowId}`).send(updateBody)
      expect(updated.status, updated.text).toBe(200)
      expect(await windowCount(world.accepting.siteId)).toBe(beforeCount + 1)
      expect(updated.body).toMatchObject({
        valid_from: updateBody.valid_from,
        valid_to: updateBody.valid_to,
        name_ar: updateBody.name_ar,
      })
    })

    async function seedCrossSiteLegacyRosterWindow() {
      const rosterSite = await seedOrgFixture({ n: 12016 })
      const person = await seedPersonFixture({ n: 12016, nameAr: 'عامل موقع النمط' })
      const contract = await seedContractFixture({
        n: 12016,
        personId: person.id,
        siteId: world.accepting.siteId,
        departmentId: world.accepting.departmentId,
        effectiveFrom: '2026-01-01',
      })
      const rosterPattern = await seedPatternFixture({ n: 12016, siteId: rosterSite.siteId })
      const assignment = await seedAssignmentFixture({
        n: 12016,
        employmentContractId: contract.id,
        departmentId: world.accepting.departmentId,
        rosterPatternId: world.accepting.patternId,
        validFrom: '2026-03-01',
        validTo: null,
      })
      // PD-503 now prevents authoring a cross-site assignment. Keep this legacy-row witness
      // by re-pointing an existing assignment under the owner role; the guard being tested
      // must still freeze rows that predate that constraint or came from older data.
      await ownerPool().query('ALTER TABLE pattern_assignment DISABLE TRIGGER pattern_assignment_contract_guard')
      try {
        await ownerPool().query(
          'UPDATE pattern_assignment SET roster_pattern_id = $2 WHERE id = $1',
          [assignment.id, rosterPattern.id],
        )
      } finally {
        await ownerPool().query('ALTER TABLE pattern_assignment ENABLE TRIGGER pattern_assignment_contract_guard')
      }
      const existing = await seedSpecialPeriodFixture({
        n: 12016,
        scopeKind: 'site',
        scopeRef: rosterSite.siteId,
        validFrom: '2026-02-01',
        validTo: '2026-02-05',
        rosterPatternId: rosterPattern.id,
        nameAr: 'نافذة قائمة قبل الاقتراح',
      })
      await seedAccountingPeriodFixture({
        departmentId: world.accepting.departmentId,
        yearMonth: MARCH,
        status: 'proposed',
      })
      const createBody = windowBody(world, {
        scope_ref: rosterSite.siteId,
        roster_pattern_id: rosterPattern.id,
        valid_from: '2026-03-23',
        valid_to: '2026-03-25',
        name_ar: 'نافذة على موقع النمط',
      })
      return { rosterSite, rosterPattern, existing, createBody }
    }

    it('refuses creating a window for the rostered pattern site across a proposed month', async () => {
      const { createBody } = await seedCrossSiteLegacyRosterWindow()
      const createRefusal = await agent.post('/api/special-periods').send(createBody)
      expect(createRefusal.status, createRefusal.text).toBe(409)
      expect((createRefusal.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)
    })

    it('refuses updating a window for the rostered pattern site across a proposed month', async () => {
      const { createBody, existing } = await seedCrossSiteLegacyRosterWindow()
      const updateRefusal = await agent.put(`/api/special-periods/${existing.id}`).send(createBody)
      expect(updateRefusal.status, updateRefusal.text).toBe(409)
      expect((updateRefusal.body as ErrorEnvelope).code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)
    })
  })
})
