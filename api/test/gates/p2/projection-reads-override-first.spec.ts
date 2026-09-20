import type {
  BreakdownEntry,
  RequiredHoursResponse,
  RosterHoursResponse,
  TransitionDayRow,
} from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  JULY,
  PHOSPHATE,
  datesOf,
  phosphateSecondsOn,
  seedAssignmentFixture,
  seedContractFixture,
  seedFlipEventFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedTransitionDayOverrideFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, gate.md §2 — `gates/p2/projection-reads-override-first.spec.ts`:
 *
 *   > with a `transition_day_override` of 12 h (6 + 6) on a date whose covering segment's
 *   > `pattern_day` says 0 h (rest) and another whose segment says 12 h, المطلوب uses the
 *   > override on both; swapping the read order in a test double makes the test fail (the
 *   > order is asserted, not assumed)
 *
 * THE DEFECT THIS IS ABOUT. PRD §5.2.2 v1.1, restated verbatim in migration 0200's header
 * over `transition_day_override`: the `EXCLUDE` constraint on `pattern_assignment` gives
 * every date to EXACTLY ONE segment, and §5.2.3's walk reads `pattern_day` from that one
 * segment — «so a split_at_handover day (6 outgoing + 6 incoming) silently loses the
 * outgoing 6 h from المطلوب at every flip, and a double_shift day (18 h) belongs to no
 * pattern at all». v1.0 had no override table and therefore no way to say what the day was
 * worth. v1.1 added the table AND the read order, and the order is the half with no schema
 * behind it: a walk that holds the row and consults it second loses exactly the six hours
 * v1.0 lost, out of a table that is sitting right there.
 *
 * WHY THERE IS NO TEST DOUBLE HERE, AND WHY THAT IS STRONGER. The gate row imagines
 * swapping the order in a double. There is nothing to double: spec §7 requires the refresh
 * to compute «per (contract, month) in one set-oriented SQL pass over `pattern_day` ∪
 * `transition_day_override`», so the order is a property of one statement and not a
 * sequence of calls a spy could sit between. So it is asserted as a PROPERTY, FROM BOTH
 * SIDES — which a spy could not do at all. A spy proves the override was READ first; this
 * proves it WON first:
 *
 *   date A — the segment's `pattern_day` says REST (0 s); the override says 12 h (6 + 6).
 *            Segment first ⇒ the day contributes 0.
 *   date B — the segment's `pattern_day` says 12 h; the override says 6 h, ALL of it on the
 *            OUTGOING side (21,600 + 0). Segment first ⇒ the day contributes 12 h.
 *
 * Only «override first» yields 12 h on A and 6 h on B. Segment-first gets both wrong, in
 * opposite directions; «override only where the segment rests» — the plausible half-fix —
 * gets A right and B wrong; crediting only the override's INCOMING half, which is the v1.1
 * defect wearing the new table as a disguise, gets both wrong. Each of those three is named
 * as a literal below and asserted against, because a spec that only checked the right
 * answer would never say WHICH wrong answer it was ruling out.
 *
 * Date B is the gate's own headline in miniature. PRD §9 requires that «the transition day's
 * outgoing hours appear in المطلوب»; on date B the outgoing half IS the whole day, so a walk
 * that drops outgoing hours reports zero for it and cannot hide behind an incoming half that
 * happens to be right.
 *
 * The world is BUILT, not flipped into existence: one open segment on A1 covers both dates
 * and never moves, so the only thing that can explain the answer is which table the walk
 * consulted first. A real flip closes the segment and opens another, which is
 * `g4-single-employee-midmonth-flip.spec.ts`'s subject and would confound this one.
 *
 * Both projections are asserted. The v1.1 note is about `required` AND `roster`, and a walk
 * that got the order right in one and wrong in the other surfaces as a difference between
 * the two that public holidays cannot explain — and since PRD-INV-22 says they differ BY
 * public holidays and by nothing else, such a gap is unattributable by construction. It
 * would be read as a PH problem for as long as anyone cared to look.
 *
 * Red until P2-T09 (`operations/rostering/projections/{walk,refresh,read}.ts` and the three
 * GET endpoints); today `/api/required-hours`, `/api/roster-hours` and
 * `/api/transition-days` all answer 404.
 */

const HOUR = 3600

/** The month case B3's monthly table works in, and the month every projection spec shares. */
const PERIOD = JULY

/** Phosphate A1, fixed morning at crew offset 0 — the assigned pattern, from the corpus. */
const MORNING_CODE = 'A1'

/**
 * Phosphate A2, fixed evening — the overrides' other pattern, seeded WITH ITS DAYS and
 * assigned to nobody. A decoy on purpose: a walk that resolved a transition day by reading
 * the incoming pattern's `pattern_day` instead of the override's own seconds would find
 * 43,200 s on date B where the override says 21,600.
 */
const EVENING_CODE = 'A2'

/**
 * The segment opens on the 7th. July 1–6 are days the man was EMPLOYED and had no roster
 * filed against — the `source: 'none'` branch of spec §2.4 («if seg is null: continue»),
 * which is a real answer and not a zero. Two of those six days carry 18 h of A1, so a walk
 * that read `pattern_day` without the segment's half-open window shows it in the total.
 */
const SEGMENT_FROM = '2026-07-07'

/** A1 says REST here. The override says 12 h — 6 outgoing + 6 incoming (PD-69, the 6 + 6). */
const DATE_A = '2026-07-14'

/** A1 says 12 h here. The override says 6 h, and every second of it is the OUTGOING half. */
const DATE_B = '2026-07-21'

const OVERRIDE_A_SECONDS = 12 * HOUR
const OVERRIDE_A_OUTGOING = 6 * HOUR
const OVERRIDE_A_INCOMING = 6 * HOUR

const OVERRIDE_B_SECONDS = 6 * HOUR
const OVERRIDE_B_OUTGOING = 6 * HOUR
const OVERRIDE_B_INCOMING = 0

/** Every date of July, and the two partitions the segment's window cuts it into. */
const ALL_DATES = datesOf(PERIOD)
const UNASSIGNED_DATES = ALL_DATES.filter((date) => date < SEGMENT_FROM)
const COVERED_DATES = ALL_DATES.filter((date) => date >= SEGMENT_FROM)
const SEGMENT_ONLY_DATES = COVERED_DATES.filter((date) => date !== DATE_A && date !== DATE_B)

/** The corpus cell for one pattern on one date. Absent = the fixture no longer covers July. */
function corpusSecondsOn(code: string, date: string): number {
  const seconds = phosphateSecondsOn(code, date)
  if (seconds === undefined) {
    throw new Error(`phosphate-roster-2026.json has no ${code} cell on ${date}`)
  }
  return seconds
}

/** Σ of the corpus row over these dates — the segment side of the walk, from the workbook. */
function corpusTotal(code: string, dates: readonly string[]): number {
  return dates.reduce((sum, date) => sum + corpusSecondsOn(code, date), 0)
}

/**
 * One month of `pattern_day` rows straight from the committed corpus vector.
 *
 * Built from the fixture rather than from the generator, for the reason
 * `api/test/fixtures/p2/index.ts` gives about every case outside B3: a generator defect must
 * not be able to make this file pass or fail. What is under test is the READ ORDER of a walk
 * over rows that already exist.
 */
function corpusDays(code: string, shiftTypeId: string): DaySpec[] {
  return ALL_DATES.map((date): DaySpec => {
    const seconds = corpusSecondsOn(code, date)
    return seconds === 0
      ? { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
      : { date, day_kind: 'work', seconds, shift_type_id: shiftTypeId }
  })
}

/**
 * A1's July, from `analysis/excel-07-analysis.md` §3 by way of the fixture's monthly table:
 * 168 h, the sixth of `168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168`. Every
 * expectation below is this number with four stated adjustments, so a fixture that drifted
 * breaks the anchor rather than quietly re-baselining the answers.
 */
const A1_JULY_SECONDS = 168 * HOUR

/**
 * المطلوب this month, in one line of arithmetic:
 *
 *     168 h  A1's July, whole
 *     − 18 h July 1–6, employed but unassigned (a 6 h Sunday and a 12 h Monday)
 *     − 12 h date B's segment value, which the override replaces
 *     + 12 h date A's override (6 + 6)  — where the segment said rest
 *     +  6 h date B's override (6 + 0)  — all of it the outgoing half
 *     = 156 h
 */
const OVERRIDE_FIRST_SECONDS = 156 * HOUR

/** Segment first: date A contributes 0 and date B its own 12 h. 156 − 12 + 6 = 150. */
const SEGMENT_FIRST_SECONDS = 150 * HOUR

/** Override first but only its INCOMING half credited — the v1.1 defect. 156 − 6 − 6 = 144. */
const INCOMING_HALF_ONLY_SECONDS = 144 * HOUR

/** Override only where the segment rests: A right, B left at its segment 12 h. 156 + 6 = 162. */
const OVERRIDE_ONLY_ON_REST_SECONDS = 162 * HOUR

/** `pattern_day` read without the segment's window: the unassigned 18 h come back. 156 + 18. */
const SEGMENT_WINDOW_IGNORED_SECONDS = 174 * HOUR

/** The contract is live all of July (`effective_from` 2026-01-01, open-ended). */
const EMPLOYED_DAYS = 31

/** Which table each date's answer must have come from — the `source` field, per date. */
function expectedSource(date: string): BreakdownEntry['source'] {
  if (date === DATE_A || date === DATE_B) return 'override'
  return date < SEGMENT_FROM ? 'none' : 'segment'
}

function entryOn(breakdown: readonly BreakdownEntry[], date: string): BreakdownEntry | undefined {
  return breakdown.find((entry) => entry.date === date)
}

function byDate(breakdown: readonly BreakdownEntry[]): BreakdownEntry[] {
  return [...breakdown].toSorted((left, right) => left.date.localeCompare(right.date))
}

type World = {
  contractId: string
  personId: string
  morningPatternId: string
  morningPatternCode: string
  eveningPatternId: string
  flipOutId: string
  flipBackId: string
}

/**
 * One contract, one open segment on A1 from the 7th, and two override rows laid on top of
 * it.
 *
 * Two flip events rather than one, because an override belongs to the flip that decided it
 * and one event carrying two effective dates would be a fiction the schema happens to
 * permit: the man is lent to the evening crew on the 14th and comes back on the 21st. The
 * SEGMENT is deliberately left alone through both — see the header.
 */
async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const contract = await seedContractFixture({ n: 1 })

  const morning = await seedPatternFixture({
    n: 1,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: MORNING_CODE,
    nameAr: 'الفوسفات A1 — صباحي ثابت',
    days: corpusDays(MORNING_CODE, shifts.morningId),
  })
  const evening = await seedPatternFixture({
    n: 2,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: EVENING_CODE,
    nameAr: 'الفوسفات A2 — مسائي ثابت',
    days: corpusDays(EVENING_CODE, shifts.eveningId),
  })

  await seedAssignmentFixture({
    employmentContractId: contract.id,
    rosterPatternId: morning.id,
    validFrom: SEGMENT_FROM,
    reason: 'إسناد A1 من السابع من تموز',
  })

  const flipOut = await seedFlipEventFixture({
    n: 1,
    effectiveFrom: DATE_A,
    scopeRef: contract.id,
    newPatternId: evening.id,
    reason: 'إعارة إلى الوردية المسائية',
  })
  const flipBack = await seedFlipEventFixture({
    n: 2,
    effectiveFrom: DATE_B,
    scopeRef: contract.id,
    newPatternId: morning.id,
    reason: 'عودة إلى الوردية الصباحية',
  })

  await seedTransitionDayOverrideFixture({
    n: 1,
    employmentContractId: contract.id,
    date: DATE_A,
    seconds: OVERRIDE_A_SECONDS,
    outgoingPatternId: morning.id,
    incomingPatternId: evening.id,
    outgoingSeconds: OVERRIDE_A_OUTGOING,
    incomingSeconds: OVERRIDE_A_INCOMING,
    flipEventId: flipOut.id,
  })
  await seedTransitionDayOverrideFixture({
    n: 2,
    employmentContractId: contract.id,
    date: DATE_B,
    seconds: OVERRIDE_B_SECONDS,
    outgoingPatternId: evening.id,
    incomingPatternId: morning.id,
    outgoingSeconds: OVERRIDE_B_OUTGOING,
    incomingSeconds: OVERRIDE_B_INCOMING,
    flipEventId: flipBack.id,
  })

  return {
    contractId: contract.id,
    personId: contract.personId,
    morningPatternId: morning.id,
    morningPatternCode: morning.code,
    eveningPatternId: evening.id,
    flipOutId: flipOut.id,
    flipBackId: flipBack.id,
  }
}

let app: TestApp
let world: World

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app.close()
})

beforeEach(async () => {
  // Per TEST, not per file: `api/test/setup.ts` truncates in a `beforeEach`, so a world
  // built once would be gone before the second `it` ran.
  world = await buildWorld()
})

async function requiredHours(): Promise<RequiredHoursResponse> {
  const { agent } = await app.asStaff()
  const response = await agent.get(
    `/api/required-hours?contract=${world.contractId}&period=${PERIOD}&face=payroll`,
  )
  expect(response.status, response.text).toBe(200)
  // CONVENTIONS §4/INV-9: the list envelope, one row inside `rows` (PD-94).
  const body = response.body as { rows?: RequiredHoursResponse[] }
  const row = body.rows?.[0]
  if (!row) throw new Error(`no required-hours row in ${JSON.stringify(response.body)}`)
  return row
}

async function rosterHours(): Promise<RosterHoursResponse> {
  const { agent } = await app.asStaff()
  const response = await agent.get(`/api/roster-hours?contract=${world.contractId}&period=${PERIOD}`)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows?: RosterHoursResponse[] }
  const row = body.rows?.[0]
  if (!row) throw new Error(`no roster-hours row in ${JSON.stringify(response.body)}`)
  return row
}

describe('phase-2 gate · the override-first walk · the world the order is observable in', () => {
  it('holds two dates where the segment and the override give DIFFERENT answers', async () => {
    // The premise every assertion in this file rests on, asserted rather than assumed. If
    // the corpus row said 12 h on date A, or 6 h on date B, the two read orders would agree
    // there and the case would pass forever without testing anything. This is the positive
    // control — it shows the detector has something real to detect — and it reads the
    // disagreement out of the DATABASE, the rows the walk will actually see, rather than out
    // of the constants at the top of this file.
    const { rows: days } = await ownerPool().query<{
      date: string
      day_kind: string
      seconds: number
    }>(
      `SELECT date::text AS date, day_kind, seconds
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND date = ANY($2::date[])
        ORDER BY date`,
      [world.morningPatternId, [DATE_A, DATE_B]],
    )
    expect(
      days.map((day) => [day.date, day.day_kind, day.seconds]),
      'the segment pattern rests on date A and works twelve hours on date B — without that ' +
        'disagreement the read order is unobservable and this whole file is vacuous',
    ).toEqual([
      [DATE_A, 'rest', 0],
      [DATE_B, 'work', 12 * HOUR],
    ])

    const { rows: overrides } = await ownerPool().query<{
      date: string
      seconds: number
      outgoing_seconds: number
      incoming_seconds: number
    }>(
      `SELECT date::text AS date, seconds, outgoing_seconds, incoming_seconds
         FROM transition_day_override
        WHERE employment_contract_id = $1
        ORDER BY date`,
      [world.contractId],
    )
    expect(
      overrides.map((row) => [row.date, row.seconds, row.outgoing_seconds, row.incoming_seconds]),
      'the two facts the flips wrote — 6 + 6 on the way out, 6 + 0 on the way back',
    ).toEqual([
      [DATE_A, OVERRIDE_A_SECONDS, OVERRIDE_A_OUTGOING, OVERRIDE_A_INCOMING],
      [DATE_B, OVERRIDE_B_SECONDS, OVERRIDE_B_OUTGOING, OVERRIDE_B_INCOMING],
    ])

    // Both dates sit inside ONE covering segment. Without that the override would be the
    // only source there is and «first» would mean nothing at all.
    const { rows: covering } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_assignment
        WHERE employment_contract_id = $1
          AND valid_from <= $2::date
          AND (valid_to IS NULL OR $2::date < valid_to)`,
      [world.contractId, DATE_A],
    )
    expect(
      Number(covering[0]?.count ?? '0'),
      'exactly one segment covers date A, so the walk has two sources to choose between',
    ).toBe(1)
  })

  it('anchors every expected number to the corpus row, not to an implementation', () => {
    // A1's July is 168 h in the fixture's own monthly table and in gate.md §2's B3 row.
    // Everything this file expects is that number with four stated adjustments, so a fixture
    // that drifted fails HERE — loudly, in one assertion — instead of silently
    // re-baselining every expectation below it.
    expect(
      corpusTotal(MORNING_CODE, ALL_DATES),
      'A1 July 2026 = 168 h, summed cell by cell out of the committed corpus vector',
    ).toBe(A1_JULY_SECONDS)
    expect(
      PHOSPHATE.patterns[MORNING_CODE]?.monthly_seconds_2026[6],
      'and the fixture’s own monthly table agrees with its day vector',
    ).toBe(A1_JULY_SECONDS)

    expect(
      corpusTotal(MORNING_CODE, UNASSIGNED_DATES),
      'the 18 h of July 1–6 the man was employed for and had no roster filed against',
    ).toBe(18 * HOUR)
    expect(
      corpusSecondsOn(MORNING_CODE, DATE_B),
      'date B is a full twelve-hour day in the pattern — the value the override must beat',
    ).toBe(12 * HOUR)

    expect(
      corpusTotal(MORNING_CODE, SEGMENT_ONLY_DATES) + OVERRIDE_A_SECONDS + OVERRIDE_B_SECONDS,
      'the segment walk over every OTHER covered day, plus the two overrides, is 156 h',
    ).toBe(OVERRIDE_FIRST_SECONDS)

    // The four candidate answers are pairwise distinct, so no assertion below can be
    // satisfied by two different read orders at once.
    expect(
      new Set([
        OVERRIDE_FIRST_SECONDS,
        SEGMENT_FIRST_SECONDS,
        INCOMING_HALF_ONLY_SECONDS,
        OVERRIDE_ONLY_ON_REST_SECONDS,
        SEGMENT_WINDOW_IGNORED_SECONDS,
      ]).size,
      'five distinct totals, or a wrong walk could produce the right number',
    ).toBe(5)
  })
})

describe('phase-2 gate · the override-first walk · المطلوب', () => {
  it('takes the override on both dates and the segment on every other one', async () => {
    const body = await requiredHours()

    expect(body.employment_contract_id, 'the answer is about the contract asked for').toBe(
      world.contractId,
    )
    expect(body.person_id, 'and names the man it is about').toBe(world.personId)
    expect(body.period, 'for the month asked for').toBe(PERIOD)
    expect(body.face, 'on the payroll face, which is what `face=payroll` requested').toBe('payroll')
    expect(
      body.employed_days,
      'the contract was live every day of July — six of them with no segment, which is a ' +
        'roster fact and not an employment one',
    ).toBe(EMPLOYED_DAYS)
    expect(
      body.absence_reduction.seconds,
      'no absences exist before phase 3, so nothing may be subtracted from this month',
    ).toBe(0)

    // The two dates, one at a time. Each on its own already refuses a read order.
    expect(
      entryOn(body.breakdown, DATE_A)?.required_seconds,
      'date A: the override says 12 h and the segment says rest — a walk that read the ' +
        'segment first contributes 0 here and loses the whole transition day',
    ).toBe(OVERRIDE_A_SECONDS)
    expect(
      entryOn(body.breakdown, DATE_B)?.required_seconds,
      'date B: the override says 6 h and the segment says 12 h — a walk that read the ' +
        'segment first contributes 12 h here and demands a shift that was handed over',
    ).toBe(OVERRIDE_B_SECONDS)

    // …and together they refuse every read order there is.
    expect(
      body.required.seconds,
      'المطلوب for July = the segment walk over every other covered day + 12 h + 6 h',
    ).toBe(OVERRIDE_FIRST_SECONDS)
    expect(
      body.required.seconds,
      'segment first: date A contributes 0 and date B its own 12 h — 150 h, and the six ' +
        'outgoing hours PRD §9 requires to appear in المطلوب are gone',
    ).not.toBe(SEGMENT_FIRST_SECONDS)
    expect(
      body.required.seconds,
      'override read but only its INCOMING half credited — 144 h. This is the v1.1 defect ' +
        'wearing the override table as a disguise: the row is there and the outgoing hours ' +
        'still vanish',
    ).not.toBe(INCOMING_HALF_ONLY_SECONDS)
    expect(
      body.required.seconds,
      'override consulted only where the segment says rest — 162 h. The plausible half-fix: ' +
        'date A right, date B still demanded at the segment value the flip replaced',
    ).not.toBe(OVERRIDE_ONLY_ON_REST_SECONDS)
    expect(
      body.required.seconds,
      '`pattern_day` read without the segment’s half-open window — 174 h, the unassigned ' +
        'first week back in the month',
    ).not.toBe(SEGMENT_WINDOW_IGNORED_SECONDS)

    // Nothing else moved these numbers: no special-period window exists in this world, so a
    // total that came out right through an adjustment cancelling an error is ruled out.
    expect(
      body.breakdown.every((entry) => entry.special_period === null),
      'no special period is seeded here — a `special_period` on any day means the walk ' +
        'invented one, and 156 h would be a coincidence rather than an answer',
    ).toBe(true)
  })

  it('labels each date with the table its answer came from', async () => {
    // `source` is the walk telling you which branch it took, and a spec that did not check
    // it would pass on a walk that coincidentally added up — two errors of six hours in
    // opposite directions give the right month for the wrong reason, and R-7's
    // <WhyThisNumber> would then explain a number using the pattern day the walk did not use.
    const body = await requiredHours()
    const entries = byDate(body.breakdown)

    expect(
      entries.map((entry) => entry.date),
      'one entry per employed date — 31, the bound migration 0201 CHECKs',
    ).toEqual(ALL_DATES)
    expect(
      entries.map((entry) => entry.source),
      'override on the two transition days, segment where a segment covers, none where ' +
        'nothing does',
    ).toEqual(ALL_DATES.map(expectedSource))

    // The floor, stated as counts, so a detector that quietly stopped labelling anything —
    // or labelled everything `segment` — fails on the shape and not only on a total.
    const counts = {
      override: entries.filter((entry) => entry.source === 'override').length,
      segment: entries.filter((entry) => entry.source === 'segment').length,
      none: entries.filter((entry) => entry.source === 'none').length,
    }
    expect(counts, 'two overrides, twenty-three segment days, six with no segment at all').toEqual({
      override: 2,
      segment: 23,
      none: 6,
    })

    // The override rows carry the override's own day kind, not the pattern day's. Date A is
    // WORK in the override and REST in A1; a `rest` label here is the segment leaking through
    // even where the seconds happen to be right.
    expect(
      entryOn(entries, DATE_A)?.day_kind,
      'the transition day is work — A1 calls it rest, and A1 is not what the walk used',
    ).toBe('work')
    expect(
      entryOn(entries, DATE_B)?.day_kind,
      'and so is the day the man came back, at six hours rather than twelve',
    ).toBe('work')

    // A segment day names the pattern it came from, which is what makes the label checkable
    // rather than decorative.
    expect(
      new Set(
        entries.filter((entry) => entry.source === 'segment').map((entry) => entry.pattern_code),
      ),
      'every segment day came from the one pattern the segment names',
      ).toEqual(new Set([world.morningPatternCode]))
    expect(
      entries.filter((entry) => entry.source === 'segment').every((entry) => entry.pattern_name_ar === 'الفوسفات A1 — صباحي ثابت'),
      'every segment day carries the human name beside the pattern code',
    ).toBe(true)
  })

  it('gives an employed date with no segment and no override a real answer, not a zero', async () => {
    // spec §2.4: «seg := pattern_assignment covering (contract, date); if seg is null:
    // continue». Continuing is the arithmetic; `source: 'none'` is the ANSWER. They are not
    // the same claim — a day the walk skipped and a day the walk found empty add the same
    // nothing to a total and mean entirely different things on R-7, and one of them is a
    // missing roster somebody has to go and file.
    const body = await requiredHours()
    const orphans = body.breakdown.filter((entry) => UNASSIGNED_DATES.includes(entry.date))

    expect(
      orphans.map((entry) => entry.date).toSorted(),
      'July 1–6: employed, unassigned, and present in the trace rather than missing from it',
    ).toEqual([...UNASSIGNED_DATES])
    expect(
      orphans.every((entry) => entry.source === 'none'),
      'no segment covers these days, so no segment may be named for them',
    ).toBe(true)
    expect(
      orphans.every((entry) => entry.pattern_code === null && entry.day_kind === null),
      'there is no pattern and no day kind to report — reporting one would be an invention',
    ).toBe(true)
    expect(
      orphans.every((entry) => entry.required_seconds === 0 && entry.roster_seconds === 0),
      'an unassigned day demands nothing, and the pattern demanded nothing either',
    ).toBe(true)

    // And the 18 h of A1 sitting on those dates stays out of the month.
    expect(
      body.required.seconds,
      'the 6 h Sunday and the 12 h Monday before the segment opened are not owed',
    ).toBe(OVERRIDE_FIRST_SECONDS)
  })
})

describe('phase-2 gate · the override-first walk · roster_hours', () => {
  it('reads the override first too — both projections or neither', async () => {
    // The v1.1 note is about BOTH walks. July 2026 holds no public holiday (the corpus block
    // is 25–30 May), so the two quantities must agree here exactly, and any gap between them
    // in THIS month is the read order and nothing else. That is precisely why an order
    // defect in only one of them is so expensive: PRD-INV-22 says المطلوب and `roster_hours`
    // differ BY public holidays, so a gap with no PH behind it gets read as a PH problem and
    // chased in the wrong module.
    const roster = await rosterHours()

    expect(roster.employment_contract_id, 'the answer is about the contract asked for').toBe(
      world.contractId,
    )
    expect(roster.period, 'for the month asked for').toBe(PERIOD)
    expect(
      roster.employed_days,
      'restricted to the days the contract was live, exactly as المطلوب is (§5.5.2)',
    ).toBe(EMPLOYED_DAYS)

    expect(
      entryOn(roster.breakdown, DATE_A)?.roster_seconds,
      'date A: `roster_hours` takes the override too — the pattern demanded rest and the ' +
        'flip demanded twelve hours',
    ).toBe(OVERRIDE_A_SECONDS)
    expect(
      entryOn(roster.breakdown, DATE_B)?.roster_seconds,
      'date B: six hours, the same six المطلوب gets — a walk reading the segment first ' +
        'reports the pattern’s twelve here',
    ).toBe(OVERRIDE_B_SECONDS)

    expect(
      roster.roster.seconds,
      '`roster_hours` for July, PH-inclusive over a month that holds no PH — 156 h',
    ).toBe(OVERRIDE_FIRST_SECONDS)
    expect(
      roster.roster.seconds,
      'a `roster_hours` walk that consulted the segment first would report 150 h beside a ' +
        'correct المطلوب of 156, and BR-6a would prorate rest pay against the wrong ' +
        'denominator in every month a flip happened in',
    ).not.toBe(SEGMENT_FIRST_SECONDS)

    expect(
      byDate(roster.breakdown).map((entry) => entry.source),
      'the same branch on the same days — the two walks disagree about public holidays and ' +
        'about nothing else',
    ).toEqual(ALL_DATES.map(expectedSource))

    const required = await requiredHours()
    expect(
      roster.roster.seconds,
      'July holds no public holiday, so the two quantities coincide here; a gap between ' +
        'them in this month is a read order, not a PH',
    ).toBe(required.required.seconds)
  })
})

describe('phase-2 gate · the override-first walk · R-11', () => {
  it('GET /transition-days returns both rows with their outgoing and incoming halves', async () => {
    // spec §4: «v1.1 — generated, read-only». R-11 renders (date, outgoing, incoming,
    // outgoing + incoming, rule, flip link), and the two halves are what deviation §8 says
    // the column pair exists for: «R-11 shows the 6 + 6; the G4 gate asserts the outgoing
    // half». A screen given only `seconds` could not tell anybody where the day went.
    const { agent } = await app.asStaff()
    const response = await agent.get(
      `/api/transition-days?contract=${world.contractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBe(200)

    const body = response.body as { rows: TransitionDayRow[]; total_row_count: number }
    expect(body.total_row_count, 'two flips in one month is two rows, not one').toBe(2)

    const rows = [...body.rows].toSorted((left, right) => left.date.localeCompare(right.date))
    expect(
      rows.map((row) => row.date),
      'the fourteenth and the twenty-first, the two days the roster turned over',
    ).toEqual([DATE_A, DATE_B])

    expect(
      rows.map((row) => [row.seconds, row.outgoing_seconds, row.incoming_seconds]),
      'the 6 + 6 on the way out and the 6 + 0 on the way back, as R-11 renders them',
    ).toEqual([
      [OVERRIDE_A_SECONDS, OVERRIDE_A_OUTGOING, OVERRIDE_A_INCOMING],
      [OVERRIDE_B_SECONDS, OVERRIDE_B_OUTGOING, OVERRIDE_B_INCOMING],
    ])
    expect(
      rows.every((row) => row.outgoing_seconds + row.incoming_seconds === row.seconds),
      'the halves sum to the day — the CHECK that stops a transition day losing half itself',
    ).toBe(true)
    expect(
      rows.reduce((sum, row) => sum + row.outgoing_seconds, 0),
      'twelve hours of OUTGOING time this month, every second of which PRD §9 requires to ' +
        'appear in المطلوب — and المطلوب above is 156 h, which contains them',
    ).toBe(12 * HOUR)

    expect(
      rows.map((row) => [row.outgoing_pattern_id, row.incoming_pattern_id]),
      'out of A1 into A2 on the 14th, back out of A2 into A1 on the 21st',
    ).toEqual([
      [world.morningPatternId, world.eveningPatternId],
      [world.eveningPatternId, world.morningPatternId],
    ])
    expect(
      rows.map((row) => row.rule_applied),
      'both days were split at the handover, and the row records which rule decided it',
    ).toEqual(['split_at_handover', 'split_at_handover'])
    expect(
      rows.map((row) => row.day_kind),
      'neither is an enforced rest — a rest transition day is 0 h by the 0200 CHECK',
    ).toEqual(['work', 'work'])
    expect(
      rows.map((row) => row.flip_event_id),
      'each row names the flip that decided it — R-11 links to the event',
    ).toEqual([world.flipOutId, world.flipBackId])
    expect(
      rows.every((row) => row.employment_contract_id === world.contractId),
      'the contract filter is honoured — R-11 is opened for one man at a time',
    ).toBe(true)
  })
})
