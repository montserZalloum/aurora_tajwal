import type {
  BreakdownEntry,
  PutAssignmentResult,
  RequiredHoursResponse,
  RosterHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { NoAbsences } from '../../../src/operations/rostering/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  applyPublicHolidays,
  corpusMonth,
  dateOf,
  datesOf,
  daysInMonth,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  type CorpusCell,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case **B5** — `docs/requirements.md` line 485:
 *
 *   > | B5 | GAS June block: ابراهيم ابو قديري GAS1→GAS2 between months |
 *   >   month-boundary pattern re-assignment | GAS rows 91–105 |
 *
 * `gate.md` §2, the row this file is named in, verbatim:
 *
 *   > GAS1 (13 × 12 = 156 h, PH 25–30 carried) in May and GAS2 (12 × 12 = 144 h) from
 *   > 1 June are two segments meeting at the 1st; المطلوب for May and June follow their own
 *   > segment; `roster_hours` for May includes the PH days' 12 h each
 *
 * ## The corpus failure
 *
 * A man moves between two MIRRORED rosters at a month boundary. GAS runs 4-on/4-off and
 * `GAS_Salary_5_2026.xlsx` SALARY rows 6 and 7 are the two halves of one wheel: every day
 * of May belongs to `GAS1` or to `GAS2` and never to both. In an `(employee, month) →
 * pattern` model the move is a field edit and the two months are whatever the field last
 * said; in the dated-segment model (FR-ROS-3c) it is two segments meeting at the 1st, and
 * each month is computed from the roster that actually covered its days. Get the boundary
 * convention wrong by one day in either direction and the man either works two rosters on
 * 1 June or none — silently, because nothing raises and both answers are numbers.
 *
 * ## A corpus limit this file states and respects
 *
 * **The June re-assignment is UNDATED in the corpus.** `DECISIONS.md` records it: the GAS
 * re-assignment block (SALARY rows 91–105) is fifteen rows of hard constants — name,
 * salary, allowance, Type, insurance — with NO month, NO dates and NO day grid. «June 2026»
 * is an inference the analysis layer itself marks INFERRED, and `verification-analysis.md`
 * reads the same block in the OPPOSITE direction, as a stale allocation still being used
 * for insurance values. **`GAS2 = 144 h` is a MAY slice and is never asserted of June.**
 *
 * So the arithmetic here is all May's, from rows 6 and 7, and June is asserted
 * STRUCTURALLY: which roster answers for the day, never how many hours it asked for. The
 * June `GAS2` slice this file seeds is SCAFFOLDING — the mirrored cycle carried forward so
 * that a June exists to ask the question of at all — and no number in this file is asserted
 * of it.
 *
 * ## May 2026, from rows 6 and 7
 *
 * | | scheduled | PH block takes | المطلوب | `roster_hours` |
 * |---|---|---|---|---|
 * | `GAS1` | 15 d — 1, 6–9, 14–17, 22–25, 30, 31 | **25 and 30** | 13 × 12 h = **156 h** | 15 × 12 h = **180 h** |
 * | `GAS2` | 16 d — 2–5, 10–13, 18–21, 26–29 | **26–29** | 12 × 12 h = **144 h** | 16 × 12 h = **192 h** |
 *
 * The block is 2026-05-25…30, six days (`MAY_PH_BLOCK`; `DECISIONS.md`'s «corpus findings
 * that correct gate.md»), and **PD-66 is the whole reason the two rows lose a different
 * number of days to the same block**: a holiday converts a WORK day only. 26–29 belong to
 * GAS2's block, so GAS1 would have RESTED them — transcribing the workbook's `PH` stamp
 * literally across GAS1's row would credit it 48 h nobody was ever going to ask for and
 * make `roster_hours`, the denominator BR-6a prorates rest pay against, 228 instead of 180.
 *
 * PRD-INV-22 then falls out as one subtraction per roster: 180 − 156 = 24 h for GAS1 (two
 * converted days) and 192 − 144 = 48 h for GAS2 (four). Two different gaps from one block,
 * on one site, in one month — which no single walk can produce twice.
 *
 * ## Built from the row, never from the generator
 *
 * Both May patterns are AUTHORED (`corpusMonth()` + `applyPublicHolidays()`), as the
 * fixture module's header requires of B5. `POST /cycles/{id}/generate` is never called: a
 * generator defect must be unable to make this file pass or fail, and
 * `cases/b/b3-phosphate-403-day-plan.spec.ts` is the row that owns the generator.
 *
 * `invariants/inv-03.spec.ts` owns the `EXCLUDE` semantics and the `409 AssignmentOverlap`
 * envelope; what is asserted here is B5's own shape — the two touching segments and the two
 * months they produce — with a live overlap attempt kept local as the control that makes
 * «they are accepted» mean something.
 *
 * Red until **P2-T06** (`PUT /assignments`) and **P2-T09** (`GET /required-hours`,
 * `GET /roster-hours`); today no rostering controller is registered and both answer 404.
 */

// ------------------------------------------------------------------ the corpus rows
//
// Day numbers exactly as the sheet lays them out. GAS runs 4-on/4-off, so GAS1's blocks are
// 30 Apr–1 May, 6–9, 14–17, 22–25, 30 May–2 Jun, and GAS2's are the four days between each
// pair. Nothing below is derived by running a cycle: these are the two rows, transcribed.

/** `GAS_Salary_5_2026.xlsx` SALARY row 6 — GAS1's May, before the holiday block. */
const GAS1_SCHEDULED_DAYS = [1, 6, 7, 8, 9, 14, 15, 16, 17, 22, 23, 24, 25, 30, 31] as const

/** SALARY row 7 — GAS2's May. The exact mirror: every day row 6 rests, row 7 works. */
const GAS2_SCHEDULED_DAYS = [2, 3, 4, 5, 10, 11, 12, 13, 18, 19, 20, 21, 26, 27, 28, 29] as const

/**
 * SCAFFOLDING, and the header says why: the corpus does not date the re-assignment and has
 * no June day grid at all. The mirrored 4-on/4-off wheel carried forward from May — GAS2
 * rested 30–31 May, so it rests 1–2 June and works 3–6 — purely so that June is a month
 * this file can ask «which roster answered?» of. NO number is asserted of it.
 */
const GAS2_JUNE_SCHEDULED_DAYS = [
  3, 4, 5, 6, 11, 12, 13, 14, 19, 20, 21, 22, 27, 28, 29, 30,
] as const

// ---------------------------------------------------------------- the golden numbers
//
// Every one is May's, from rows 6 and 7 above, and each is stated as its own multiplication
// so a failure names the days it lost rather than a magnitude.

/** One GAS shift. The site runs a flat 12 h daily with no handover (`SH-Y12`). */
const SHIFT_SECONDS = 43_200

/** GAS1's المطلوب: 13 × 12 h = 156 h. `gate.md`'s own «13 × 12 = 156 h». */
const GAS1_REQUIRED_SECONDS = 561_600

/** GAS1's `roster_hours`: 15 × 12 h = 180 h — the two converted days kept at their hours. */
const GAS1_ROSTER_SECONDS = 648_000

/** What the block took from GAS1: the 25th and the 30th, 2 × 12 h = 24 h. */
const GAS1_CONVERTED_SECONDS = 86_400

/** GAS2's المطلوب: 12 × 12 h = 144 h. `gate.md`'s own «12 × 12 = 144 h». */
const GAS2_REQUIRED_SECONDS = 518_400

/** GAS2's `roster_hours`: 16 × 12 h = 192 h. */
const GAS2_ROSTER_SECONDS = 691_200

/** What the block took from GAS2: 26–29, 4 × 12 h = 48 h — twice GAS1's loss. */
const GAS2_CONVERTED_SECONDS = 172_800

/** 13 + 12. The other six days of May are the block, and belong to neither man's المطلوب. */
const DAYS_EXACTLY_ONE_ROSTER_DEMANDS = 25

// ------------------------------------------------------------------------- the dates

const JUNE = '2026-06'
const MAY_FROM = '2026-05-01'
/** The 1st, and the day the two segments meet: `[…, 2026-06-01)` + `[2026-06-01, ∞)`. */
const JUNE_FROM = '2026-06-01'
/** The last day May's segment covers. Half-open, so it is `valid_to` minus one. */
const MAY_LAST_DAY = '2026-05-31'
/** Inside BOTH of the mover's segments — the overlap the EXCLUDE must still refuse. */
const OVERLAPPING_FROM = '2026-05-15'

/** GAS1's two days inside the block. Work days, so PD-66 converts them. */
const GAS1_CONVERTED_DATES = ['2026-05-25', '2026-05-30'] as const

/** GAS2's four. The block's other four days, which is the whole of the asymmetry. */
const GAS2_CONVERTED_DATES = ['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29'] as const

/** In the block and REST for GAS1 — the four cells a literal transcription would inflate. */
const GAS1_RESTED_THROUGH_THE_BLOCK = GAS2_CONVERTED_DATES

const GAS1_CODE = 'GAS1'
const GAS2_CODE = 'GAS2'

/** pg's exclusion_violation — asserted by code, so a trigger failure cannot pass for it. */
const EXCLUSION_VIOLATION = '23P01'

// ------------------------------------------------------------------- the day shapes

/**
 * One GAS roster month from its scheduled day numbers, through `corpusMonth()`.
 *
 * A scheduled day is a flat 12 h cell and every other day is a blank rest cell, which is
 * how rows 6 and 7 are actually written. The holiday block is laid over the result by
 * `applyPublicHolidays()` — never transcribed as `{ ph: 12 }` — because that helper is the
 * one that enforces PD-66, and PD-66 is the reason GAS1 and GAS2 lose different days.
 */
function gasMonth(
  period: string,
  scheduledDays: readonly number[],
  shiftTypeId: string | null,
): DaySpec[] {
  const scheduled = new Set(scheduledDays)
  const cells: CorpusCell[] = Array.from({ length: daysInMonth(period) }, (_, index) =>
    scheduled.has(index + 1) ? 12 : null,
  )
  return corpusMonth(period, cells, shiftTypeId)
}

const gas1May = (shiftTypeId: string | null = null): DaySpec[] =>
  applyPublicHolidays(gasMonth(MAY, GAS1_SCHEDULED_DAYS, shiftTypeId), MAY_PH_BLOCK)

const gas2May = (shiftTypeId: string | null = null): DaySpec[] =>
  applyPublicHolidays(gasMonth(MAY, GAS2_SCHEDULED_DAYS, shiftTypeId), MAY_PH_BLOCK)

const gas2June = (shiftTypeId: string | null = null): DaySpec[] =>
  gasMonth(JUNE, GAS2_JUNE_SCHEDULED_DAYS, shiftTypeId)

/**
 * The «مرآة» detector: the dates on which BOTH rosters demand work.
 *
 * Factored out so it can be fed a real violation. A scan that only ever reports `[]` over
 * the good data proves that the scan ran, not that it can see anything — so the spec below
 * runs this same function over a deliberately broken mirror and asserts it names the day.
 */
function daysBothDemandWork(left: readonly DaySpec[], right: readonly DaySpec[]): string[] {
  const demanded = new Set(
    right.filter((day) => day.day_kind === 'work').map((day) => day.date),
  )
  return left
    .filter((day) => day.day_kind === 'work' && demanded.has(day.date))
    .map((day) => day.date)
}

/** Work or public holiday — the days a roster CLAIMED, before PD-66 decided which is which. */
const isScheduled = (day: DaySpec): boolean => day.day_kind !== 'rest'

// ----------------------------------------------------------------------- the world

type World = {
  gas1MayPatternId: string
  gas2MayPatternId: string
  gas2JunePatternId: string
  /** On GAS1 for the whole of May. The 156 / 180 man. */
  gas1ContractId: string
  /** On GAS2 for the whole of May. The 144 / 192 man, and GAS1's mirror. */
  gas2ContractId: string
  /** ابراهيم ابو قديري's shape: GAS1 through May, GAS2 from the 1st. */
  moverContractId: string
  /** The same move, left half-recorded, for the API to finish through `PUT /assignments`. */
  apiMoverContractId: string
  departmentId: string | null
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })

  // BR-14 identity is (code, site/department, period start), which is why GAS2's May and
  // GAS2's June are two rows carrying one code — and why the mover's second segment can
  // point at a June roster without disturbing the May one his neighbour is standing on.
  const gas1MayPattern = await seedPatternFixture({
    n: 1,
    code: GAS1_CODE,
    nameAr: 'الغاز — الطاقم الأول',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: gas1May(shifts.dailyId),
  })
  const gas2MayPattern = await seedPatternFixture({
    n: 2,
    code: GAS2_CODE,
    nameAr: 'الغاز — الطاقم الثاني',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: gas2May(shifts.dailyId),
  })
  const gas2JunePattern = await seedPatternFixture({
    n: 3,
    code: GAS2_CODE,
    nameAr: 'الغاز — الطاقم الثاني',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: gas2June(shifts.dailyId),
  })

  const contractOptions = {
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    // GAS's twelve rostered men are «شفتات» — the first live shifts population in the
    // corpus batch (`analysis/docs-analysis.md` §23). The five يوميات on `K` are not here.
    attendanceType: 'شفتات',
  } as const

  const onGas1 = await seedContractFixture({ n: 1, ...contractOptions })
  const onGas2 = await seedContractFixture({ n: 2, ...contractOptions })
  const mover = await seedContractFixture({ n: 3, ...contractOptions })
  const apiMover = await seedContractFixture({ n: 4, ...contractOptions })

  await seedAssignmentFixture({
    n: 1,
    employmentContractId: onGas1.id,
    rosterPatternId: gas1MayPattern.id,
    validFrom: MAY_FROM,
    validTo: JUNE_FROM,
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: onGas2.id,
    rosterPatternId: gas2MayPattern.id,
    validFrom: MAY_FROM,
    validTo: JUNE_FROM,
  })

  // The case itself. Two segments, one contract, meeting at the 1st — the only model in
  // which «GAS1→GAS2 between months» is a fact about dates rather than a field somebody
  // overwrote.
  await seedAssignmentFixture({
    n: 3,
    employmentContractId: mover.id,
    rosterPatternId: gas1MayPattern.id,
    validFrom: MAY_FROM,
    validTo: JUNE_FROM,
    reason: 'الطاقم الأول حتى نهاية أيار',
  })
  await seedAssignmentFixture({
    n: 4,
    employmentContractId: mover.id,
    rosterPatternId: gas2JunePattern.id,
    validFrom: JUNE_FROM,
    validTo: null,
    reason: 'إعادة إسناد إلى الطاقم الثاني مع بداية الشهر',
  })

  // Half of the same move, for the endpoint to complete.
  await seedAssignmentFixture({
    n: 5,
    employmentContractId: apiMover.id,
    rosterPatternId: gas1MayPattern.id,
    validFrom: MAY_FROM,
    validTo: JUNE_FROM,
    reason: 'الطاقم الأول حتى نهاية أيار',
  })

  return {
    gas1MayPatternId: gas1MayPattern.id,
    gas2MayPatternId: gas2MayPattern.id,
    gas2JunePatternId: gas2JunePattern.id,
    gas1ContractId: onGas1.id,
    gas2ContractId: onGas2.id,
    moverContractId: mover.id,
    apiMoverContractId: apiMover.id,
    departmentId: org.openDepartmentId,
  }
}

// ------------------------------------------------------------------- the endpoints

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
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId}&period=${period}: no row`)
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
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId}&period=${period}: no row`)
  return row
}

const patternCodesIn = (breakdown: readonly BreakdownEntry[]): string[] => [
  ...new Set(breakdown.map((entry) => entry.pattern_code ?? '∅')),
]

// =====================================================================================

describe('case B5 · the two mirrored GAS rosters, May 2026, before anything is seeded', () => {
  // The premise. If rows 6 and 7 were not complements, or if the block did not take a
  // different number of days from each, every assertion further down would be satisfiable
  // by one walk done twice — and «مرآة» would be a word in a comment rather than a property.

  it('takes only GAS1’s own two days out of the six-day block (PD-66)', () => {
    const days = gas1May()
    const holidays = days.filter((day) => day.day_kind === 'public_holiday')

    expect(
      holidays.map((day) => day.date),
      'the block is 2026-05-25…30, but GAS1 was scheduled on only the 25th and the 30th — ' +
        'a holiday converts a WORK day and leaves a rest day alone',
    ).toEqual([...GAS1_CONVERTED_DATES])

    for (const date of GAS1_RESTED_THROUGH_THE_BLOCK) {
      const day = days.find((candidate) => candidate.date === date)
      expect(
        day?.day_kind,
        `${date} is GAS2’s block; GAS1 rested it, and the workbook’s PH stamp across every ` +
          'row must not turn it into a day GAS1 was owed',
      ).toBe('rest')
      expect(day?.seconds, `${date} costs GAS1 nothing at all`).toBe(0)
    }
  })

  it('takes GAS2’s four, which is the same block costing the mirror twice as much', () => {
    const days = gas2May()

    expect(
      days.filter((day) => day.day_kind === 'public_holiday').map((day) => day.date),
      'GAS2 was scheduled 26–29, so the block converts four of its days',
    ).toEqual([...GAS2_CONVERTED_DATES])

    for (const date of GAS1_CONVERTED_DATES) {
      expect(
        days.find((candidate) => candidate.date === date)?.day_kind,
        `${date} is GAS1’s block; GAS2 rested it`,
      ).toBe('rest')
    }
  })

  it('adds up to 156 h and 180 h for GAS1 — المطلوب and roster_hours, from the row', () => {
    const days = gas1May()

    expect(
      days.filter(isScheduled).length,
      'fifteen scheduled days: 1, 6–9, 14–17, 22–25, 30, 31 (SALARY row 6)',
    ).toBe(GAS1_SCHEDULED_DAYS.length)
    expect(
      requiredSecondsOf(days),
      'المطلوب = 13 × 12 h = 156 h — the block’s two days demand nothing of the employee',
    ).toBe(GAS1_REQUIRED_SECONDS)
    expect(
      rosterSecondsOf(days),
      'roster_hours = 15 × 12 h = 180 h — the pattern still demanded those two days, and ' +
        'BR-6a prorates rest pay against what the pattern demanded',
    ).toBe(GAS1_ROSTER_SECONDS)
  })

  it('adds up to 144 h and 192 h for GAS2 — a different pair from the same block', () => {
    const days = gas2May()

    expect(
      days.filter(isScheduled).length,
      'sixteen scheduled days: 2–5, 10–13, 18–21, 26–29 (SALARY row 7)',
    ).toBe(GAS2_SCHEDULED_DAYS.length)
    expect(requiredSecondsOf(days), 'المطلوب = 12 × 12 h = 144 h').toBe(GAS2_REQUIRED_SECONDS)
    expect(rosterSecondsOf(days), 'roster_hours = 16 × 12 h = 192 h').toBe(GAS2_ROSTER_SECONDS)

    expect(
      GAS1_ROSTER_SECONDS - GAS1_REQUIRED_SECONDS,
      'PRD-INV-22 for GAS1: 180 − 156 = 24 h, the 25th and the 30th',
    ).toBe(GAS1_CONVERTED_SECONDS)
    expect(
      GAS2_ROSTER_SECONDS - GAS2_REQUIRED_SECONDS,
      'and for GAS2: 192 − 144 = 48 h, 26–29. Two gaps from one block in one month — ' +
        'no single quantity can be both',
    ).toBe(GAS2_CONVERTED_SECONDS)
  })

  it('is a mirror: no day of May is demanded by both, and 25 of the 31 by exactly one', () => {
    const first = gas1May()
    const second = gas2May()

    // The floor. `daysBothDemandWork` over two empty months also returns `[]`.
    expect(first, 'thirty-one day rows for GAS1').toHaveLength(31)
    expect(second, 'thirty-one day rows for GAS2').toHaveLength(31)
    expect(
      first.filter((day) => day.day_kind === 'work').length,
      'thirteen of GAS1’s fifteen scheduled days survive the block as work',
    ).toBe(13)
    expect(second.filter((day) => day.day_kind === 'work').length, 'twelve of GAS2’s sixteen').toBe(12)

    expect(
      daysBothDemandWork(first, second),
      '«مرآة»: one wheel read half a rotation apart, so no day of May asks the same man twice',
    ).toEqual([])

    const demandedByOne = datesOf(MAY).filter(
      (date) =>
        first.find((day) => day.date === date)?.day_kind === 'work' ||
        second.find((day) => day.date === date)?.day_kind === 'work',
    )
    expect(
      demandedByOne.length,
      '13 + 12 = 25 of May’s 31 days are demanded by exactly one roster; the other six are ' +
        'the holiday block, which belongs to neither man’s المطلوب',
    ).toBe(DAYS_EXACTLY_ONE_ROSTER_DEMANDS)

    // And the stronger half: the two rosters PARTITION the month. Every one of the 31 days
    // was claimed — as work or as a converted holiday — by exactly one of them.
    for (const date of datesOf(MAY)) {
      const claims = [first, second].filter((month) =>
        month.some((day) => day.date === date && isScheduled(day)),
      ).length
      expect(claims, `${date} is claimed by exactly one of the two rosters`).toBe(1)
    }
  })

  it('names the day when the mirror is actually broken — the detector can see', () => {
    // The positive control the scan above is worthless without. Feed it one real violation:
    // GAS2 also working the 6th, which is GAS1's. A `daysBothDemandWork` that had been
    // quietly returning `[]` — a typo in the filter, a comparison against the wrong field —
    // passes the case above forever and fails here.
    const sabotaged = gas2May().map((day) =>
      day.date === dateOf(MAY, 6)
        ? { ...day, day_kind: 'work' as const, seconds: SHIFT_SECONDS }
        : day,
    )

    expect(
      daysBothDemandWork(gas1May(), sabotaged),
      'the 6th is GAS1’s; a roster that also claims it is a double-claim the mirror forbids',
    ).toEqual([dateOf(MAY, 6)])
  })
})

describe('case B5 · two segments meeting at 2026-06-01', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('accepts both — half-open ranges touch and do not overlap', async () => {
    const { rows } = await ownerPool().query<{
      valid_from: string
      valid_to: string | null
      code: string
    }>(
      `SELECT to_char(a.valid_from, 'YYYY-MM-DD') AS valid_from,
              to_char(a.valid_to, 'YYYY-MM-DD') AS valid_to,
              p.code
         FROM pattern_assignment a
         JOIN roster_pattern p ON p.id = a.roster_pattern_id
        WHERE a.employment_contract_id = $1
        ORDER BY a.valid_from`,
      [world.moverContractId],
    )

    expect(
      rows,
      'GAS1 for May and GAS2 open-ended from the 1st — `[)` everywhere (CONVENTIONS §3, ' +
        'PD-64), so the two share zero days and both live',
    ).toEqual([
      { valid_from: MAY_FROM, valid_to: JUNE_FROM, code: GAS1_CODE },
      { valid_from: JUNE_FROM, valid_to: null, code: GAS2_CODE },
    ])
  })

  it('still refuses a segment that genuinely overlaps them', async () => {
    // Without this, «they are accepted» is a claim about a constraint that might not exist.
    // The 15th is inside the May segment and the range runs open-ended through the June one.
    await expect(
      ownerPool().query(
        `INSERT INTO pattern_assignment
           (id, person_id, employment_contract_id, department_id, roster_pattern_id,
            valid_from, valid_to, reason, created_by)
         SELECT $1, c.person_id, c.id, c.department_id, $2, $3::date, NULL,
                'مقطع متقاطع — ضبط', 'spec'
           FROM employment_contract c WHERE c.id = $4`,
        [fixtureId('ASGN', 91), world.gas2MayPatternId, OVERLAPPING_FROM, world.moverContractId],
      ),
      'PRD-INV-3: two segments claiming one day makes المطلوب whichever the walk read first',
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION })
  })

  it('leaves no gap: 31 May and 1 June each resolve, to different rosters', async () => {
    const { rows } = await ownerPool().query<{
      date: string
      count: string
      code: string | null
    }>(
      `SELECT to_char(probe.day, 'YYYY-MM-DD') AS date,
              count(a.id)::text AS count,
              min(p.code) AS code
         FROM (VALUES ($2::date), ($3::date)) AS probe(day)
         LEFT JOIN pattern_assignment a
                ON a.employment_contract_id = $1
               AND daterange(a.valid_from, a.valid_to, '[)') @> probe.day
         LEFT JOIN roster_pattern p ON p.id = a.roster_pattern_id
        GROUP BY probe.day
        ORDER BY probe.day`,
      [world.moverContractId, MAY_LAST_DAY, JUNE_FROM],
    )

    const may = rows.find((row) => row.date === MAY_LAST_DAY)
    const june = rows.find((row) => row.date === JUNE_FROM)

    expect(
      Number(may?.count ?? '0'),
      '31 May is covered by exactly one segment — one day off the boundary convention in ' +
        'either direction leaves this 0 (a hole) or 2 (a double claim)',
    ).toBe(1)
    expect(Number(june?.count ?? '0'), 'and so is 1 June').toBe(1)
    expect(may?.code, 'the last day of May belongs to the outgoing roster').toBe(GAS1_CODE)
    expect(june?.code, 'the 1st belongs to the incoming one — the move is a date, not an edit').toBe(
      GAS2_CODE,
    )
  })

  it('points June at a pattern row of its own, sharing the code and not the identity', async () => {
    // BR-14: identity is (code, site/department, period start). Without it «GAS2» is one
    // name for two months of hours and the cross-file join that produced B1 and B2 is back.
    expect(
      world.gas2JunePatternId,
      'GAS2-in-June and GAS2-in-May are two roster_pattern rows',
    ).not.toBe(world.gas2MayPatternId)

    const { rows } = await ownerPool().query<{ code: string; period_start: string }>(
      `SELECT code, to_char(period_start, 'YYYY-MM-DD') AS period_start
         FROM roster_pattern
        WHERE id = ANY($1::text[])
        ORDER BY period_start`,
      [[world.gas2MayPatternId, world.gas2JunePatternId]],
    )
    expect(rows.map((row) => row.code), 'one code').toEqual([GAS2_CODE, GAS2_CODE])
    expect(
      rows.map((row) => row.period_start),
      'two period starts, which is what makes them different rosters',
    ).toEqual([MAY_FROM, JUNE_FROM])
  })
})

describe('case B5 · المطلوب and roster_hours follow the segment that covered the days', () => {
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

  it('answers 156 h and 180 h for a man on GAS1 all May', async () => {
    const required = await requiredHours(agent, world.gas1ContractId, MAY)
    const roster = await rosterHours(agent, world.gas1ContractId, MAY)

    expect(
      required.required.seconds,
      'المطلوب = 13 × 12 h = 156 h (gate.md’s «13 × 12 = 156 h»); the 25th and the 30th left it',
    ).toBe(GAS1_REQUIRED_SECONDS)
    expect(
      roster.roster.seconds,
      'roster_hours keeps the PH days at 12 h each: 15 × 12 h = 180 h',
    ).toBe(GAS1_ROSTER_SECONDS)
    expect(
      roster.roster.seconds - required.required.seconds,
      'and the gap is the converted days themselves — 2 × 12 h. PRD-INV-22 in one subtraction',
    ).toBe(GAS1_CONVERTED_SECONDS)

    // FR-ROS-4's reduction is a DIFFERENT subtraction. If it were non-zero, 156 h could be
    // the wrong walk plus a compensating concession.
    expect(
      required.absence_reduction.seconds,
      'nobody is absent here — the 24 h gap is the holidays and only the holidays',
    ).toBe(0)
    expect(
      required.absence_source,
      'and the honest no-op says its own name rather than returning a silent zero',
    ).toBe(NoAbsences.name)
  })

  it('answers 144 h and 192 h for his mirror on GAS2, from the same block', async () => {
    const required = await requiredHours(agent, world.gas2ContractId, MAY)
    const roster = await rosterHours(agent, world.gas2ContractId, MAY)

    expect(
      required.required.seconds,
      'المطلوب = 12 × 12 h = 144 h (gate.md’s «12 × 12 = 144 h»)',
    ).toBe(GAS2_REQUIRED_SECONDS)
    expect(roster.roster.seconds, 'roster_hours = 16 × 12 h = 192 h').toBe(GAS2_ROSTER_SECONDS)
    expect(
      roster.roster.seconds - required.required.seconds,
      '4 × 12 h — TWICE the gap the same block opened in GAS1, because PD-66 converts only ' +
        'the days the roster was scheduled to work',
    ).toBe(GAS2_CONVERTED_SECONDS)
  })

  it('carries every converted day at 12 h in roster_hours and at nothing in المطلوب', async () => {
    const required = await requiredHours(agent, world.gas1ContractId, MAY)
    const holidays = required.breakdown.filter((entry) => entry.day_kind === 'public_holiday')

    expect(
      holidays.map((entry) => entry.date),
      'GAS1’s breakdown names the 25th and the 30th and no other day of the block',
    ).toEqual([...GAS1_CONVERTED_DATES])

    for (const entry of holidays) {
      expect(entry.required_seconds, `${entry.date} demands nothing of the employee`).toBe(0)
      expect(
        entry.roster_seconds,
        `${entry.date} still cost the roster its 12 h — that is what BR-6a prorates against`,
      ).toBe(SHIFT_SECONDS)
    }

    // The contrast that gives those two entries their meaning: 26–29 are in the SAME block
    // and are worth nothing in either quantity, because GAS1 was resting them.
    for (const date of GAS1_RESTED_THROUGH_THE_BLOCK) {
      const entry = required.breakdown.find((candidate) => candidate.date === date)
      expect(entry?.day_kind, `${date} is GAS2’s block day; for GAS1 it is plain rest`).toBe('rest')
      expect(
        entry?.roster_seconds,
        `${date} adds nothing to roster_hours either — crediting it would make 180 into 228`,
      ).toBe(0)
    }
  })

  it('gives the mover May entirely on GAS1: 156 h, and GAS2 on no day of it', async () => {
    const required = await requiredHours(agent, world.moverContractId, MAY)

    expect(
      required.required.seconds,
      'his May is the segment that covered May — the same 156 h as the man who never moved',
    ).toBe(GAS1_REQUIRED_SECONDS)

    expect(
      required.breakdown.map((entry) => entry.date),
      'thirty-one traced days, in order — the floor under the two claims below',
    ).toEqual(datesOf(MAY))
    expect(
      patternCodesIn(required.breakdown),
      'ONE roster answered for the whole month, and its name is GAS1',
    ).toEqual([GAS1_CODE])
    expect(
      required.breakdown.filter((entry) => entry.source !== 'segment'),
      'every day came from the covering segment; there is no override and no uncovered day',
    ).toEqual([])
  })

  it('gives him June entirely on GAS2, and asserts no number of it', async () => {
    // STRUCTURAL, deliberately. The corpus does not date the re-assignment: SALARY rows
    // 91–105 are fifteen rows of constants with no month, no dates and no day grid, «June
    // 2026» is marked INFERRED by the analysis layer, and `verification-analysis.md` reads
    // the block in the opposite direction as a stale allocation. `GAS2 = 144 h` is a MAY
    // slice. So what is asserted here is WHICH ROSTER ANSWERED, which the segments make
    // true, and never HOW MANY HOURS, which nothing in the corpus can settle.
    const required = await requiredHours(agent, world.moverContractId, JUNE)

    expect(
      required.breakdown.map((entry) => entry.date),
      'thirty traced days, in order — an empty breakdown would satisfy both claims below',
    ).toEqual(datesOf(JUNE))
    expect(
      patternCodesIn(required.breakdown),
      'GAS2 on every entry: the June segment is the only one covering June',
    ).toEqual([GAS2_CODE])
    expect(
      required.breakdown.filter((entry) => entry.pattern_code === GAS1_CODE),
      'and GAS1 on NONE — the roster he left does not follow him across the boundary',
    ).toEqual([])
  })

  it('hands 31 May to GAS1 and 1 June to GAS2, in the breakdowns themselves', async () => {
    const may = await requiredHours(agent, world.moverContractId, MAY)
    const june = await requiredHours(agent, world.moverContractId, JUNE)

    const lastOfMay = may.breakdown.find((entry) => entry.date === MAY_LAST_DAY)
    const firstOfJune = june.breakdown.find((entry) => entry.date === JUNE_FROM)

    expect(lastOfMay?.source, '31 May resolves — it is not a hole').toBe('segment')
    expect(firstOfJune?.source, 'and neither is 1 June').toBe('segment')
    expect(lastOfMay?.pattern_code, 'the last day of May is still GAS1’s').toBe(GAS1_CODE)
    expect(
      firstOfJune?.pattern_code,
      'the 1st is GAS2’s. The two days are consecutive and answered by different rosters, ' +
        'which is the whole of «GAS1→GAS2 between months»',
    ).toBe(GAS2_CODE)
    expect(
      lastOfMay?.required_seconds,
      '31 May is one of GAS1’s thirteen work days, at its own 12 h',
    ).toBe(SHIFT_SECONDS)
  })

  it('records the same move through PUT /assignments, opening rather than splitting', async () => {
    // P2-T06's half of B5. The 1st is the first day the standing segment does NOT cover, so
    // R-5's drag-to-split has nothing to split and the endpoint opens a second segment.
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.apiMoverContractId,
      department_id: world.departmentId,
      roster_pattern_id: world.gas2JunePatternId,
      valid_from: JUNE_FROM,
      valid_to: null,
      reason: 'إعادة إسناد إلى الطاقم الثاني مع بداية الشهر',
    })

    expect(response.status, response.text).toBeLessThan(300)
    const result = response.body as PutAssignmentResult
    expect(
      result.outcome,
      'the 1st touches the standing segment’s exclusive upper bound; nothing is cut in two',
    ).toBe('opened')

    const { rows } = await ownerPool().query<{ valid_from: string; valid_to: string | null }>(
      `SELECT to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
              to_char(valid_to, 'YYYY-MM-DD') AS valid_to
         FROM pattern_assignment
        WHERE employment_contract_id = $1
        ORDER BY valid_from`,
      [world.apiMoverContractId],
    )
    expect(rows, 'two segments meeting at the 1st, the first one unchanged').toEqual([
      { valid_from: MAY_FROM, valid_to: JUNE_FROM },
      { valid_from: JUNE_FROM, valid_to: null },
    ])
  })
})
