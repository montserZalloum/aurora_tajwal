import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type {
  AssignmentOverlapDetails,
  AssignmentRow,
  FieldError,
  PutAssignmentResult,
  RequiredHoursResponse,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { witnessMashaqbeh } from '../../fixtures/p1/index.js'
import {
  PHOSPHATE,
  datesOf,
  phosphateSecondsOn,
  requiredSecondsOf,
  seedAssignmentFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { appRolePool, ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 — `gates/p2/assignment-split-and-open-ended.spec.ts`:
 *
 *   «`PUT /assignments` on a date inside an open-ended segment returns two segments, the
 *    first closed at the split date (exclusive), the second open-ended; `department_id`
 *    mismatching the contract's department is rejected; closing never deletes»
 *
 * ## The corpus failure this row is about
 *
 * «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1). A roster is not a field on an
 * `(employee, month)` row — it is an OPEN-ENDED dated segment that runs until somebody
 * moves the man, and moving him mid-month is the ordinary act, not the exception (spec §6
 * puts ~30 % of the seeded population on a second segment from **2026-06-16**). The
 * previous system could not express it at all, which is why one crew's month and another's
 * had to be reconciled by hand every time a supervisor swapped two men on the 16th.
 *
 * Three things have to be true of that act, and each one is a different way to lose a day:
 *
 *   **The split answers with BOTH bars.** R-5 draws a timeline; a caller told only about
 *   the segment that OPENED would leave the old bar at its old length and draw two rosters
 *   over the same fortnight. `PutAssignmentResult.segments` is plural for that reason.
 *
 *   **The boundary is exclusive.** `[valid_from, valid_to)` (CONVENTIONS §3, PD-64). Split
 *   at the 16th and the first segment covers the 15th and NOT the 16th. This file refuses
 *   to state that as a range comparison alone, because a convention nobody can price is a
 *   convention that will be got wrong: it asserts the number المطلوب comes out as, and the
 *   two numbers an off-by-one produces on either side.
 *
 *   **Nothing is ever deleted.** Closing sets `valid_to`. INV-10 is not a policy anybody
 *   has to remember here — there is no `DELETE` grant on the table at all, and archival is
 *   a column, not an absence.
 *
 * ## The month, and why these two patterns
 *
 * Phosphate **A1** (fixed morning, crew offset 0) and **B1** (the same cycle read half a
 * rotation later, offset 7) — «مرآة»: one crew works exactly the days the other rests.
 * That is what makes 2026-06-15 and 2026-06-16 worth splitting on. Both days are REST for
 * A1 and a whole twelve-hour shift for B1, so each of the two days is attributed visibly,
 * and an off-by-one in either direction moves June's المطلوب to a number that belongs to
 * one crew's whole month:
 *
 *   split on the 16th, half-open  →  84 h + 96 h = **180 h**  (belongs to neither crew)
 *   the 16th given to A1 as well  →  168 h — A1's own whole June
 *   the 15th given to B1 already  →  192 h — B1's own whole June
 *
 * Every one of those numbers is computed from `phosphate-roster-2026.json`, cell for cell,
 * by the first `describe` below before a line of application code runs. The generator is
 * never called: a generator defect must be unable to make this row pass or fail
 * (`cases/b/b3-phosphate-403-day-plan.spec.ts` owns the generator).
 *
 * June also carries no public holiday in the corpus — the block is 2026-05-25…30 — so
 * المطلوب and `roster_hours` coincide all month and the only thing that can move the number
 * is the boundary. That is deliberate: `projection-ph-difference.spec.ts` owns PRD-INV-22.
 *
 * ## Which half is red
 *
 * **Red until P2-T06** (`assignment.service.ts`, `PUT /assignments`,
 * `POST /assignments/{id}/close`): the router matches nothing today and answers 404. The
 * two cases that read المطلوب additionally need **P2-T09**, which owns the walk.
 *
 * Two `describe`s are GREEN today and are here on purpose, as the controls the API half
 * rests on: migration 0200's department trigger, and the `EXCLUDE` seen on an UPDATE. A
 * refusal asserted only at the HTTP layer is a refusal one service rewrite away from
 * vanishing; a constraint asserted only in the database is one no operator ever meets.
 */

// ------------------------------------------------------------------ the calendar

/** The month spec §6 puts the corpus's own second segment in. */
const JUNE = '2026-06'
const JUNE_FROM = '2026-06-01'
const AUGUST_FROM = '2026-08-01'
const SEPTEMBER_FROM = '2026-09-01'

/** The split date — «~30 % get a second segment from 2026-06-16» (spec §6). */
const SPLIT_ON = '2026-06-16'

/** The last day the first segment covers. `[from, to)`, so it is the 15th and not the 16th. */
const DAY_BEFORE_SPLIT = '2026-06-15'

/** One day the wrong way: the cut a closed-range implementation would make instead. */
const DAY_AFTER_SPLIT = '2026-06-17'

/** A date INSIDE the segment that opens on the 16th — where item 7's close reaches. */
const INSIDE_THE_NEIGHBOUR = '2026-06-20'

const A1_CODE = 'A1'
const B1_CODE = 'B1'
const A2_CODE = 'A2'

// ---------------------------------------------------------------- golden numbers
//
// Every one of these is `api/test/fixtures/p2/phosphate-roster-2026.json`'s, and the first
// describe below re-derives each of them from that file before anything is seeded. None is
// an implementation's, and none is arithmetic this file performed on an implementation's
// answer (CONVENTIONS §5).

/** Jan = 0, so June is index 5 of `monthly_seconds_2026`. */
const JUNE_INDEX = 5

/** A1's whole June 2026: 168 h. `monthly_hours_2026[5]`, and `gate.md`'s own A1 list. */
const A1_JUNE_SECONDS = 604_800

/** B1's whole June 2026: 192 h. `monthly_hours_2026[5]` — B1's list runs 204/168/174/168/174/192. */
const B1_JUNE_SECONDS = 691_200

/** A1 over `[2026-06-01, 2026-06-16)`: one 6 h Sunday, six 12 h days, one 6 h Sunday = 84 h. */
const A1_BEFORE_SPLIT_SECONDS = 302_400

/** B1 over `[2026-06-16, 2026-07-01)`: 96 h — and B1 is working while A1 rests. */
const B1_FROM_SPLIT_SECONDS = 345_600

/** 84 h + 96 h. An employee's month is the SUM OF HIS SEGMENTS (FR-ROS-3c). */
const SPLIT_JUNE_SECONDS = 648_000

/** One whole shift. What the 16th is worth to B1, and what an off-by-one moves. */
const TWELVE_HOURS = 43_200

/** June has thirty days and زيد was employed for all of them. */
const EMPLOYED_DAYS_JUNE = 30

// ------------------------------------------------------------------- pg and prose

/** 0200's `pattern_assignment_matches_contract()` raises with this ERRCODE. */
const RESTRICT_VIOLATION = '23001'
/** The EXCLUDE, which speaks on an UPDATE exactly as it does on an INSERT. */
const EXCLUSION_VIOLATION = '23P01'
const NO_OVERLAP_CONSTRAINT = 'pattern_assignment_no_overlap'
const INSUFFICIENT_PRIVILEGE = '42501'

/** `message_ar` must be Arabic, not a second copy of the English. */
const ARABIC = /[؀-ۿ]/

// ----------------------------------------------------------------------- the world

type World = {
  /** A3 زيد المشاقبة's «التعبئة» contract — monthly, live since 2026-01-01. */
  contractId: string
  personId: string
  /** «التعبئة». The contract's own department, and the only one its segments may name. */
  departmentId: string
  /** «الشافطة». A real department at the same site — and the wrong one for this contract. */
  otherDepartmentId: string
  /** His daily contract, which lives in «الشافطة» and holds no segment at all. */
  otherContractId: string
  siteId: string
  a1Id: string
  b1Id: string
  /** A third roster, so a collision names a segment nobody could confuse with the other two. */
  a2Id: string
  /** The open-ended A1 segment from 1 June — «يضل ماشي عليه لحد ما أجي أغيّره». */
  standingId: string
}

/**
 * One Phosphate pattern's June, straight out of the committed corpus vector.
 *
 * A positive cell is a work day at exactly those seconds; a zero is rest. Nothing is
 * inferred — the 6 h boundary Sundays arrive as 21,600 because the fixture says 21,600, not
 * because this file knows anything about handover moments.
 */
function juneFromTheCorpus(code: string, shiftTypeId: string | null): DaySpec[] {
  return datesOf(JUNE).map((date): DaySpec => {
    const seconds = phosphateSecondsOn(code, date)
    if (seconds === undefined) throw new Error(`${date} is outside the corpus fixture's range`)
    return seconds > 0
      ? { date, day_kind: 'work', seconds, shift_type_id: shiftTypeId }
      : { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
  })
}

/** Σ over June of A1 up to `cut` and B1 from `cut` on — the month a split at `cut` produces. */
function splitJuneSeconds(cut: string): number {
  return datesOf(JUNE).reduce((total, date) => {
    const seconds = phosphateSecondsOn(date < cut ? A1_CODE : B1_CODE, date)
    if (seconds === undefined) throw new Error(`${date} is outside the corpus fixture's range`)
    return total + seconds
  }, 0)
}

/**
 * زيد المشاقبة, his «التعبئة» contract on A1 from 1 June, open-ended.
 *
 * A3 is the witness this row wants: one man, TWO contracts, one per department, both live
 * on the same day. Every mistake the department trigger exists to stop is one keystroke
 * away in his file — and «الشافطة» is a department that really exists at the same site, so
 * the refusal below cannot be explained by a missing row or a foreign key.
 */
async function buildWorld(): Promise<World> {
  // The Phosphate crew patterns are SITE-WIDE, as the seed files them (`seed/p2/cycles.ts`: the
  // crews span departments; PD-503) — so the positive control below can put his «الشافطة»
  // contract on A1, and the only thing that can refuse the wrong-department insert is the
  // segment's own department.
  const mashaqbeh = await witnessMashaqbeh()
  const shifts = await seedShiftTypesFixture({ siteId: mashaqbeh.siteId })

  const a1 = await seedPatternFixture({
    n: 1,
    code: A1_CODE,
    nameAr: 'الفوسفات A1 — صباحي ثابت',
    siteId: mashaqbeh.siteId,
    departmentId: null,
    days: juneFromTheCorpus(A1_CODE, shifts.morningId),
  })
  const b1 = await seedPatternFixture({
    n: 2,
    code: B1_CODE,
    nameAr: 'الفوسفات B1 — صباحي ثابت، الطاقم المرآة',
    siteId: mashaqbeh.siteId,
    departmentId: null,
    days: juneFromTheCorpus(B1_CODE, shifts.morningId),
  })
  const a2 = await seedPatternFixture({
    n: 3,
    code: A2_CODE,
    nameAr: 'الفوسفات A2 — مسائي ثابت',
    siteId: mashaqbeh.siteId,
    departmentId: null,
    days: juneFromTheCorpus(A2_CODE, shifts.eveningId),
  })

  const standing = await seedAssignmentFixture({
    n: 1,
    employmentContractId: mashaqbeh.monthlyContractId,
    rosterPatternId: a1.id,
    validFrom: JUNE_FROM,
    validTo: null,
    reason: 'الطاقم الأول — إسناد مفتوح',
  })

  return {
    contractId: mashaqbeh.monthlyContractId,
    personId: mashaqbeh.personId,
    departmentId: mashaqbeh.packingDepartmentId,
    otherDepartmentId: mashaqbeh.suctionDepartmentId,
    otherContractId: mashaqbeh.dailyContractId,
    siteId: mashaqbeh.siteId,
    a1Id: a1.id,
    b1Id: b1.id,
    a2Id: a2.id,
    standingId: standing.id,
  }
}

// -------------------------------------------------------------------- the probes

type Segment = {
  id: string
  roster_pattern_id: string
  department_id: string | null
  valid_from: string
  valid_to: string | null
}

async function segmentsOf(employmentContractId: string): Promise<Segment[]> {
  const { rows } = await ownerPool().query<Segment>(
    `SELECT id, roster_pattern_id, department_id,
            valid_from::text AS valid_from, valid_to::text AS valid_to
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from`,
    [employmentContractId],
  )
  return rows
}

/** Counts come back from pg as STRINGS. */
async function segmentCount(employmentContractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM pattern_assignment WHERE employment_contract_id = $1',
    [employmentContractId],
  )
  return Number(rows[0]?.count ?? '0')
}

type AuditProbe = { entity_type: string; entity_id: string; action: string; at: string }

/** Every audit row about these segment rows, by `entity_id` — whatever `entity_type` is called. */
async function auditRowsFor(segmentIds: readonly string[]): Promise<AuditProbe[]> {
  const { rows } = await ownerPool().query<AuditProbe>(
    `SELECT entity_type, entity_id, action, at::text AS at
       FROM audit_event
      WHERE entity_id = ANY($1::text[])
      ORDER BY entity_id`,
    [[...segmentIds]],
  )
  return rows
}

/**
 * The transaction each row was last written by (`xmin`).
 *
 * Two rows written in ONE transaction carry the same `xmin`; two written in two do not.
 * This is the only way to assert «one transaction» that a service cannot satisfy by doing
 * the two writes in a row and hoping nothing fails in between.
 */
async function transactionIdsOf(segmentIds: readonly string[]): Promise<string[]> {
  const { rows } = await ownerPool().query<{ id: string; xid: string }>(
    `SELECT id, xmin::text AS xid
       FROM pattern_assignment
      WHERE id = ANY($1::text[])
      ORDER BY valid_from`,
    [[...segmentIds]],
  )
  return rows.map((row) => row.xid)
}

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: JUNE })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

/** The two segments a split leaves behind, oldest first. */
function inDateOrder(segments: readonly AssignmentRow[]): AssignmentRow[] {
  return [...segments].toSorted((a, b) => a.valid_from.localeCompare(b.valid_from))
}

/**
 * The one request this whole file turns on: R-5's drag, as `PUT /assignments`.
 *
 * `valid_to` is `null` — open-ended — because that is the schema's default and the
 * customer's own description of the normal case. Nothing here clamps it.
 */
function splitRequest(world: World, patternId: string) {
  return {
    employment_contract_id: world.contractId,
    department_id: world.departmentId,
    roster_pattern_id: patternId,
    valid_from: SPLIT_ON,
    valid_to: null,
    reason: 'سحب الحدّ إلى السادس عشر — نقل الطاقم',
  }
}

// ======================================================================= premises

describe('phase-2 gate · the corpus month the boundary is measured on', () => {
  // Everything below is derived from `phosphate-roster-2026.json` before a row is seeded
  // and before an endpoint is called. If A1 and B1 agreed on the 15th and the 16th, every
  // assertion in this file about «the first segment covers the 15th and not the 16th»
  // would be satisfiable by an implementation that got the boundary wrong.

  it('has A1 resting and B1 working on BOTH 2026-06-15 and 2026-06-16', () => {
    expect(
      phosphateSecondsOn(A1_CODE, DAY_BEFORE_SPLIT),
      'A1 is mid-rest on the 15th — the day the first segment must still cover',
    ).toBe(0)
    expect(
      phosphateSecondsOn(B1_CODE, DAY_BEFORE_SPLIT),
      'and B1 is working it, so the 15th is attributed and not merely absent',
    ).toBe(TWELVE_HOURS)
    expect(
      phosphateSecondsOn(A1_CODE, SPLIT_ON),
      'A1 is still resting on the 16th — the day the first segment must NOT cover',
    ).toBe(0)
    expect(
      phosphateSecondsOn(B1_CODE, SPLIT_ON),
      'B1 works it: whichever segment owns the 16th, the month says so out loud',
    ).toBe(TWELVE_HOURS)
  })

  it('reads 168 h for A1 and 192 h for B1 over the whole of June', () => {
    const a1 = juneFromTheCorpus(A1_CODE, null)
    const b1 = juneFromTheCorpus(B1_CODE, null)

    expect(requiredSecondsOf(a1), "A1's own June — 168 h, the sixth entry of gate.md's list").toBe(
      A1_JUNE_SECONDS,
    )
    expect(
      PHOSPHATE.patterns[A1_CODE]?.monthly_seconds_2026[JUNE_INDEX],
      'and the same number the extraction script wrote into the monthly table',
    ).toBe(A1_JUNE_SECONDS)
    expect(requiredSecondsOf(b1), "B1's own June — 192 h").toBe(B1_JUNE_SECONDS)
    expect(PHOSPHATE.patterns[B1_CODE]?.monthly_seconds_2026[JUNE_INDEX]).toBe(B1_JUNE_SECONDS)

    // No public holiday falls in June — the corpus block is 2026-05-25…30 — so nothing but
    // the boundary can move this month's المطلوب. `projection-ph-difference.spec.ts` owns
    // the month where the two quantities part company.
    expect(
      a1.filter((day) => day.day_kind === 'public_holiday'),
      'June carries no PH day, so المطلوب and roster_hours coincide all month',
    ).toEqual([])
    expect(b1.filter((day) => day.day_kind === 'public_holiday')).toEqual([])
  })

  it('prices the half-open boundary: 180 h correct, 168 h one day late, 192 h one day early', () => {
    // The convention is only real where a number changes because of it. These three are
    // that number, and the two wrong ones are not near-misses — each is one crew's WHOLE
    // June, which is exactly how an off-by-one passes a review.
    expect(
      splitJuneSeconds(SPLIT_ON),
      '84 h on A1 + 96 h on B1 = 180 h — an employee’s month is the sum of his segments',
    ).toBe(SPLIT_JUNE_SECONDS)
    expect(
      splitJuneSeconds(DAY_AFTER_SPLIT),
      'give the 16th to A1 as well and June reads 168 h — A1’s own whole month',
    ).toBe(A1_JUNE_SECONDS)
    expect(
      splitJuneSeconds(DAY_BEFORE_SPLIT),
      'hand the 15th to B1 already and it reads 192 h — B1’s own whole month',
    ).toBe(B1_JUNE_SECONDS)

    // And the halves, so a failure in the endpoint cases below names which side moved.
    const a1Half = juneFromTheCorpus(A1_CODE, null).filter((day) => day.date < SPLIT_ON)
    const b1Half = juneFromTheCorpus(B1_CODE, null).filter((day) => day.date >= SPLIT_ON)
    expect(requiredSecondsOf(a1Half), 'A1 over [2026-06-01, 2026-06-16) = 84 h').toBe(
      A1_BEFORE_SPLIT_SECONDS,
    )
    expect(requiredSecondsOf(b1Half), 'B1 over [2026-06-16, 2026-07-01) = 96 h').toBe(
      B1_FROM_SPLIT_SECONDS,
    )
  })
})

// ========================================================================= the split

describe('phase-2 gate · PUT /api/assignments splits an open-ended segment', () => {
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
    // Per TEST, never in `beforeAll`: `test/setup.ts` truncates in a `beforeEach`, and that
    // takes the `user_account` row `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('answers outcome «split» and returns BOTH segments — the shortened bar and the new one', async () => {
    const before = await segmentsOf(world.contractId)
    expect(before, 'one open-ended segment stands before the drag').toEqual([
      {
        id: world.standingId,
        roster_pattern_id: world.a1Id,
        department_id: world.departmentId,
        valid_from: JUNE_FROM,
        valid_to: null,
      },
    ])

    const response = await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))
    expect(response.status, response.text).toBeLessThan(300)

    const result = response.body as PutAssignmentResult
    expect(
      result.outcome,
      'the 16th lies INSIDE the standing segment, so this is a split and not an open',
    ).toBe('split')

    const [first, second] = inDateOrder(result.segments)
    expect(
      result.segments,
      'R-5 has to redraw the timeline: a caller told only about the new bar would leave ' +
        'the old one at its old length and paint two rosters over the same fortnight',
    ).toHaveLength(2)

    expect(first?.id, 'the first is the segment that was standing — shortened, not replaced').toBe(
      world.standingId,
    )
    expect(first?.roster_pattern_id).toBe(world.a1Id)
    expect(first?.pattern_code, 'named by the code the planner recognises, not by id alone').toBe(
      A1_CODE,
    )
    expect(first?.pattern_name_ar).toBe('الفوسفات A1 — صباحي ثابت')
    expect(first?.valid_from, 'it still starts where it started').toBe(JUNE_FROM)
    expect(
      first?.valid_to,
      'and now ends at the split date, EXCLUSIVE — the 16th is the first day it does not cover',
    ).toBe(SPLIT_ON)

    expect(second?.roster_pattern_id, 'the second carries the roster that was asked for').toBe(
      world.b1Id,
    )
    expect(second?.pattern_code).toBe(B1_CODE)
    expect(second?.pattern_name_ar).toBe('الفوسفات B1 — صباحي ثابت، الطاقم المرآة')
    expect(second?.valid_from, 'opening exactly where the first one closed').toBe(SPLIT_ON)
    expect(
      second?.valid_to,
      'open-ended — «يضل ماشي عليه لحد ما أجي أغيّره», and the default the caller sent',
    ).toBeNull()
    expect(second?.id, 'a new row, not the old one wearing a new pattern').not.toBe(
      world.standingId,
    )

    // The segment is per DEPARTMENT (third meeting §3.1) and both halves stay in the one
    // the contract belongs to. A split that quietly dropped the department would leave a
    // roster nobody looks for in the right place.
    expect([first?.department_id, second?.department_id]).toEqual([
      world.departmentId,
      world.departmentId,
    ])
    expect([first?.employment_contract_id, second?.employment_contract_id]).toEqual([
      world.contractId,
      world.contractId,
    ])
    expect([first?.person_id, second?.person_id], 'both about زيد, and both say so').toEqual([
      world.personId,
      world.personId,
    ])
  })

  it('leaves exactly two rows in the table, the old one shortened IN PLACE', async () => {
    await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))

    const segments = await segmentsOf(world.contractId)
    expect(segments, 'two segments, meeting at the 16th').toHaveLength(2)
    expect(await segmentCount(world.contractId), 'and nothing else was written').toBe(2)

    expect(
      segments[0]?.id,
      'the standing row was UPDATED — INV-10 leaves no other way, there is no DELETE grant ' +
        'on this table and no archival column on it either',
    ).toBe(world.standingId)
    expect(segments.map((segment) => segment.valid_from)).toEqual([JUNE_FROM, SPLIT_ON])
    expect(
      segments.map((segment) => segment.valid_to),
      'the first closes exactly where the second opens: adjacent, not overlapping',
    ).toEqual([SPLIT_ON, null])
    expect(segments.map((segment) => segment.roster_pattern_id)).toEqual([world.a1Id, world.b1Id])
  })

  it('attributes 2026-06-15 to A1 and 2026-06-16 to B1 — and June comes out at 180 h', async () => {
    // The half-open convention, priced. Needs P2-T09 as well as P2-T06.
    await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))

    const required = await requiredHours(agent, world.contractId)

    const fifteenth = required.breakdown.find((entry) => entry.date === DAY_BEFORE_SPLIT)
    expect(
      fifteenth?.pattern_code,
      'the 15th is still the first segment’s day, and A1 is resting it',
    ).toBe(A1_CODE)
    expect(fifteenth?.source, 'read from the covering segment, not from an override').toBe('segment')
    expect(fifteenth?.day_kind).toBe('rest')
    expect(fifteenth?.required_seconds).toBe(0)

    const sixteenth = required.breakdown.find((entry) => entry.date === SPLIT_ON)
    expect(
      sixteenth?.pattern_code,
      'the 16th belongs to the segment that OPENED on it — `[from, to)` and nothing else',
    ).toBe(B1_CODE)
    expect(sixteenth?.source).toBe('segment')
    expect(sixteenth?.day_kind).toBe('work')
    expect(
      sixteenth?.required_seconds,
      'a whole twelve-hour shift, which is what the boundary is worth',
    ).toBe(TWELVE_HOURS)

    expect(
      required.required.seconds,
      '84 h on A1 + 96 h on B1 = 180 h — the sum of his segments, not either roster’s month',
    ).toBe(SPLIT_JUNE_SECONDS)
    expect(
      required.required.seconds,
      'and NOT 168 h, which is what giving the 16th to A1 as well would produce',
    ).not.toBe(A1_JUNE_SECONDS)
    expect(
      required.required.seconds,
      'and NOT 192 h, which is what taking the 15th from A1 would produce',
    ).not.toBe(B1_JUNE_SECONDS)

    expect(required.employed_days, 'live all thirty days of June').toBe(EMPLOYED_DAYS_JUNE)
    expect(required.breakdown.map((entry) => entry.date)).toEqual(datesOf(JUNE))
  })
})

// ================================================================== one transaction

describe('phase-2 gate · the split is ONE transaction', () => {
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

  it('lands both rows and both audit rows together — one audit_event per row written', async () => {
    // Spec §2.2, verbatim: «one transaction, one `audit_event` per row». Two writes done
    // in a row, unwrapped, satisfy every assertion about the RESULT and none about the
    // failure — which is the case below.
    expect(
      await auditRowsFor([world.standingId]),
      'the fixture seeded the standing segment through ownerPool(), so nothing is audited yet',
    ).toEqual([])

    await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))

    const segments = await segmentsOf(world.contractId)
    const ids = segments.map((segment) => segment.id)
    expect(ids, 'two rows were written').toHaveLength(2)

    const [firstXid, secondXid] = await transactionIdsOf(ids)
    expect(
      firstXid,
      'both rows carry the SAME xmin: postgres stamps every row a transaction writes with ' +
        'that transaction’s id, so this is «one transaction» as a fact and not as a comment',
    ).toBe(secondXid)

    const audit = await auditRowsFor(ids)
    expect(audit, 'one audit row per row written — two rows, two events').toHaveLength(2)
    expect(
      audit.map((row) => row.entity_id).toSorted(),
      'one about the segment that was shortened, one about the segment that opened',
    ).toEqual([...ids].toSorted())

    const shortened = audit.find((row) => row.entity_id === world.standingId)
    const opened = audit.find((row) => row.entity_id !== world.standingId)
    expect(
      shortened?.action,
      'the standing segment was UPDATED — an audit trail that calls it a create has lost ' +
        'the fact that a bar the planner was looking at got shorter',
    ).toBe('update')
    expect(opened?.action, 'and the second segment was created').toBe('create')
    expect(
      new Set(audit.map((row) => row.entity_type)).size,
      'one table, one entity_type — two spellings of one write are two things to search for',
    ).toBe(1)
    expect(
      shortened?.entity_type,
      'and it names the assignment, so R-5’s history is findable at all',
    ).toMatch(/assignment/)

    expect(
      shortened?.at,
      '`now()` is the TRANSACTION timestamp in postgres: two audit rows written in one ' +
        'transaction share it to the microsecond, and two written in two do not',
    ).toBe(opened?.at)
  })

  it('writes NEITHER segment nor audit row when the split collides', async () => {
    // The failure, forced where it can actually be reached. The standing segment is closed
    // at 1 August and a second one stands open from there on A2; the request splits at the
    // 16th and asks for a range that runs to 1 September — straight through the August
    // segment. The EXCLUDE refuses it (PRD-INV-3), and the question this case asks is what
    // is left behind: a half-applied split shortens the June segment, fails to open the
    // new one, and leaves زيد with no roster at all from the 16th — while المطلوب for June
    // quietly drops to 84 h and nothing anywhere says why.
    await ownerPool().query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
      world.standingId,
      AUGUST_FROM,
    ])
    const august = await seedAssignmentFixture({
      n: 2,
      employmentContractId: world.contractId,
      rosterPatternId: world.a2Id,
      validFrom: AUGUST_FROM,
      validTo: null,
      reason: 'الطاقم المسائي من آب',
    })

    const before = await segmentsOf(world.contractId)
    expect(before, 'two segments stand before the request: June→August, and August onward').toHaveLength(2)

    const response = await agent.put('/api/assignments').send({
      ...splitRequest(world, world.b1Id),
      valid_to: SEPTEMBER_FROM,
    })

    expect(response.status, response.text).toBe(409)
    const envelope = response.body as {
      code: string
      message_ar: string
      message_en: string
      details: AssignmentOverlapDetails
      trace_id: string
    }
    expect(
      envelope.code,
      'the EXCLUDE raised a 23P01 and the caller is owed a domain code, not a 500',
    ).toBe(DOMAIN_ERROR_CODES.AssignmentOverlap)
    expect(
      envelope.details.conflicting_segment.id,
      'and the segment that is standing in the way, by id, so R-5 can draw it',
    ).toBe(august.id)
    expect(envelope.details.conflicting_segment.pattern_code).toBe(A2_CODE)
    expect(envelope.details.conflicting_segment.pattern_name_ar).toBe('الفوسفات A2 — مسائي ثابت')
    expect(envelope.details.conflicting_segment.person_name_ar).toBe('زيد المشاقبة')
    expect(envelope.details.conflicting_segment.department_name_ar).toBe('التعبئة')
    expect(envelope.message_ar, 'the operator reads Arabic first').toMatch(ARABIC)
    expect(envelope.trace_id, 'every envelope carries one').toBeTruthy()

    expect(
      await segmentsOf(world.contractId),
      'the June segment is still its full length and no third row exists — a failure INSIDE ' +
        'the transaction leaves neither half of the split',
    ).toEqual(before)
    expect(await segmentCount(world.contractId), 'still exactly two segments').toBe(2)
    expect(
      await auditRowsFor([world.standingId, august.id]),
      'and no audit row survived the rollback either: an audit writer that opened its own ' +
        'transaction would record a shortening that never happened',
    ).toEqual([])
  })
})

// ==================================================================== the department

describe('phase-2 gate · a segment belongs to its contract’s own department', () => {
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

  it('answers 422 ValidationFailed naming department_id, and writes nothing', async () => {
    // What an operator meets. زيد really does work in «الشافطة» — on his OTHER contract —
    // so this is the mistake a supervisor makes, not one a fuzzer invents: the department
    // exists, the site is right, the man is right, and the roster would still land where
    // nobody would look for it (third meeting §3.1: one contract, one department, one roster).
    const before = await segmentsOf(world.contractId)

    const response = await agent.put('/api/assignments').send({
      ...splitRequest(world, world.b1Id),
      department_id: world.otherDepartmentId,
    })

    expect(response.status, response.text).toBe(422)
    const envelope = response.body as {
      code: string
      message_ar: string
      message_en: string
      details: { fields: FieldError[] }
      trace_id: string
    }
    expect(envelope.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(
      envelope.details.fields.map((field) => field.path),
      'the field that is wrong, by name — R-5 binds the error to the input it came from',
    ).toContain('department_id')
    expect(envelope.message_ar, 'the operator reads Arabic first').toMatch(ARABIC)
    expect(envelope.message_ar).not.toBe(envelope.message_en)
    expect(envelope.trace_id).toBeTruthy()

    expect(
      await segmentsOf(world.contractId),
      'a refused segment shortens nothing: the standing bar is untouched',
    ).toEqual(before)
  })

  it('accepts the very same request once it names the contract’s own department', async () => {
    // The control. Without it, «the wrong department is refused» is satisfied by a service
    // that refuses every PUT — and R-5's drag, the daily act on site, would be impossible
    // while this row reported green.
    const response = await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))

    expect(response.status, response.text).toBeLessThan(300)
    expect((response.body as PutAssignmentResult).outcome).toBe('split')
    expect(
      (await segmentsOf(world.contractId)).map((segment) => segment.department_id),
      'both halves in «التعبئة», where the contract lives',
    ).toEqual([world.departmentId, world.departmentId])
  })

  it('is refused by migration 0200’s trigger on a DIRECT insert too — every write path', async () => {
    // GREEN today, and here because the 422 above is one service rewrite from vanishing.
    // The API answer is what an operator meets; the trigger is what makes the rule true of
    // the seed, of a migration, of a repair script somebody runs at midnight, and of the
    // owner connection — the most privileged one this harness has.
    //
    // The daily contract is used because it holds NO segment at all, so the EXCLUDE has
    // nothing to say and the department is the only thing that can refuse this insert.
    await expect(
      seedAssignmentFixture({
        n: 4,
        employmentContractId: world.otherContractId,
        rosterPatternId: world.a1Id,
        departmentId: world.departmentId,
        validFrom: JUNE_FROM,
        validTo: null,
        reason: 'مقطع باسم القسم الخطأ — يجب أن يُرفض',
      }),
      'a segment filed against a department its contract does not belong to is a roster ' +
        'nobody will ever look for in the right place',
    ).rejects.toMatchObject({
      code: RESTRICT_VIOLATION,
      message: expect.stringContaining(world.departmentId),
    })

    expect(await segmentCount(world.otherContractId), 'nothing was written').toBe(0)

    // And the positive control, one line later: the SAME insert with «الشافطة» — the
    // department that contract really belongs to — goes through. The refusal is about the
    // department and not about the row, the pattern, or the man.
    await seedAssignmentFixture({
      n: 5,
      employmentContractId: world.otherContractId,
      rosterPatternId: world.a1Id,
      departmentId: world.otherDepartmentId,
      validFrom: JUNE_FROM,
      validTo: null,
      reason: 'الشافطة — يوميات',
    })
    expect(
      (await segmentsOf(world.otherContractId)).map((segment) => segment.department_id),
      'his daily contract’s segment sits in «الشافطة», which is where that contract is',
    ).toEqual([world.otherDepartmentId])
  })
})

// ======================================================================== closing

describe('phase-2 gate · closing sets a date and never deletes', () => {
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

  it('sets valid_to and leaves the row exactly where it was — count before and after', async () => {
    const before = await segmentCount(world.contractId)
    expect(before, 'one segment stands').toBe(1)

    const response = await agent
      .post(`/api/assignments/${world.standingId}/close`)
      .send({ valid_to: SPLIT_ON, reason: 'إغلاق المقطع عند السادس عشر' })

    expect(response.status, response.text).toBeLessThan(300)
    const closed = response.body as AssignmentRow
    expect(closed.id, 'the same row answers — closing is an edit, not a replacement').toBe(
      world.standingId,
    )
    expect(closed.valid_to, 'the exclusive upper bound the caller named').toBe(SPLIT_ON)
    expect(closed.valid_from, 'and it still starts where it started').toBe(JUNE_FROM)

    expect(
      await segmentCount(world.contractId),
      'INV-10: archival is a COLUMN, not an absence — the row count cannot drop',
    ).toBe(before)

    const rows = await segmentsOf(world.contractId)
    expect(rows.map((row) => row.id), 'and the id still resolves').toEqual([world.standingId])
    expect(rows[0]?.valid_to).toBe(SPLIT_ON)

    // The operator-visible half: the closed segment is still listed, which is the whole
    // difference between «closed» and «gone».
    const list = await agent
      .get('/api/assignments')
      .query({ contract: world.contractId, period: JUNE })
    expect(list.status, list.text).toBe(200)
    const body = list.body as { rows: AssignmentRow[]; total_row_count: number }
    expect(
      body.rows.map((row) => row.id),
      'a closed segment is a segment with an end date, and R-5 still draws it',
    ).toContain(world.standingId)
  })

  it('has no DELETE grant on pattern_assignment, and raises when one is attempted', async () => {
    // GREEN today (migration 0002), and asserted here rather than only in `inv-10.spec.ts`
    // because «closing never deletes» is this row's own claim: the reason a close can only
    // set a column is that the application role has no other verb available to it.
    const pool = appRolePool()
    try {
      const { rows } = await pool.query<{
        del: boolean
        trunc: boolean
        ins: boolean
        upd: boolean
        sel: boolean
      }>(
        `SELECT has_table_privilege(current_user, 'pattern_assignment', 'DELETE')   AS del,
                has_table_privilege(current_user, 'pattern_assignment', 'TRUNCATE') AS trunc,
                has_table_privilege(current_user, 'pattern_assignment', 'INSERT')   AS ins,
                has_table_privilege(current_user, 'pattern_assignment', 'UPDATE')   AS upd,
                has_table_privilege(current_user, 'pattern_assignment', 'SELECT')   AS sel`,
      )
      expect(rows[0]?.del, 'no DELETE, so a close has nothing else it could have been').toBe(false)
      expect(rows[0]?.trunc, 'nor TRUNCATE, the obvious way around it').toBe(false)
      // …while the three verbs a split actually needs are all there, which is what makes
      // the missing DELETE a deliberate policy rather than a broken grant.
      expect(rows[0]?.ins, 'a split opens a segment').toBe(true)
      expect(rows[0]?.upd, 'and shortens one').toBe(true)
      expect(rows[0]?.sel).toBe(true)

      await expect(
        pool.query('DELETE FROM pattern_assignment WHERE id = $1', [world.standingId]),
        'attempted, not merely absent — a grant that "stays false" proves nothing',
      ).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE })
    } finally {
      await pool.end()
    }

    expect(await segmentCount(world.contractId), 'the row is still there').toBe(1)
  })

  it('stops covering days from valid_to on, and a new segment may start exactly there', async () => {
    // Item by item: close at the 16th, then open on the 16th. Two calls where the split was
    // one — and the month has to come out the same, or one of the two roads is wrong.
    const closeResponse = await agent
      .post(`/api/assignments/${world.standingId}/close`)
      .send({ valid_to: SPLIT_ON, reason: 'إغلاق المقطع عند السادس عشر' })
    expect(closeResponse.status, closeResponse.text).toBeLessThan(300)

    const openResponse = await agent.put('/api/assignments').send(splitRequest(world, world.b1Id))
    expect(openResponse.status, openResponse.text).toBeLessThan(300)
    expect(
      (openResponse.body as PutAssignmentResult).outcome,
      'nothing covers the 16th any more, so this opens a segment rather than splitting one',
    ).toBe('opened')

    const segments = await segmentsOf(world.contractId)
    expect(segments.map((segment) => segment.valid_from)).toEqual([JUNE_FROM, SPLIT_ON])
    expect(
      segments.map((segment) => segment.valid_to),
      'they touch and they do not overlap — the closed one’s last day is the 15th',
    ).toEqual([SPLIT_ON, null])
    expect(segments[0]?.id, 'and the closed segment is the same row, shortened').toBe(
      world.standingId,
    )

    const required = await requiredHours(agent, world.contractId)
    expect(
      required.breakdown.find((entry) => entry.date === DAY_BEFORE_SPLIT)?.pattern_code,
      'the closed segment still covers its last day',
    ).toBe(A1_CODE)
    expect(
      required.breakdown.find((entry) => entry.date === SPLIT_ON)?.pattern_code,
      'and stops covering the day it was closed at',
    ).toBe(B1_CODE)
    expect(
      required.required.seconds,
      'close-then-open and R-5’s drag are the same month — 180 h — or one of them is wrong',
    ).toBe(SPLIT_JUNE_SECONDS)
  })
})

// ======================================================= closing into a neighbour

/**
 * `gate.md` gives closing no upper bound of its own, so this file asserts the two halves
 * separately and reports what it found.
 *
 * **What it found:** the `EXCLUDE` is NOT silent here. Extending a segment's upper bound
 * past its neighbour's start makes the two `daterange`s overlap, and an exclusion
 * constraint is checked on `UPDATE` exactly as on `INSERT` — so the refusal is real in the
 * database before any service sees it, and the first case below (GREEN today) proves that
 * rather than assuming it. The service's remaining job is therefore the one spec §2.2
 * already gives it for a colliding `PUT`: turn the `23P01` into `409 AssignmentOverlap`
 * naming the segment that is standing there.
 *
 * If P2-T06 refuses it some other way — a `422` on the ground that a close may only shrink
 * — then the code in the second case is what changes, and nothing else: the load-bearing
 * assertions are that the request FAILS and that the two segments and the month are exactly
 * as they were. Those hold under either design, and they are the ones a silent extension
 * would break.
 */
describe('phase-2 gate · closing at a date inside another segment', () => {
  let app: TestApp
  let world: World
  let agent: Agent
  let neighbourId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
    // Two adjacent segments, exactly as a split leaves them: A1 to the 16th, B1 from it.
    await ownerPool().query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
      world.standingId,
      SPLIT_ON,
    ])
    neighbourId = (
      await seedAssignmentFixture({
        n: 3,
        employmentContractId: world.contractId,
        rosterPatternId: world.b1Id,
        validFrom: SPLIT_ON,
        validTo: null,
        reason: 'الطاقم المرآة من السادس عشر',
      })
    ).id
  })

  it('is refused by the EXCLUDE itself — an UPDATE overlaps exactly as an INSERT does', async () => {
    // GREEN today. The control the API case rests on: without it, «the service refuses it»
    // could be satisfied by a service that refuses for its own reasons while the database
    // would have let the two rosters claim the 16th through the 19th together.
    await expect(
      ownerPool().query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
        world.standingId,
        INSIDE_THE_NEIGHBOUR,
      ]),
      'extending the first segment to the 20th makes it claim four days the second already has',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    const segments = await segmentsOf(world.contractId)
    expect(
      segments.map((segment) => segment.valid_to),
      'the refused UPDATE moved nothing',
    ).toEqual([SPLIT_ON, null])
  })

  it('is refused through POST /assignments/{id}/close, and moves nothing', async () => {
    const before = await segmentsOf(world.contractId)

    const response = await agent
      .post(`/api/assignments/${world.standingId}/close`)
      .send({ valid_to: INSIDE_THE_NEIGHBOUR, reason: 'تمديد الإغلاق إلى العشرين' })

    // The refusal, first as the fact that matters and then as the code this phase spells it
    // with. A close that succeeded here would give the 16th–19th to two rosters at once, and
    // المطلوب for June would become whichever segment the walk read first.
    expect(response.status, response.text).toBeGreaterThanOrEqual(400)
    expect(
      (response.body as { code: string }).code,
      'the same refusal a colliding PUT gets, because it is the same collision (spec §2.2)',
    ).toBe(DOMAIN_ERROR_CODES.AssignmentOverlap)
    expect(
      (response.body as { details: AssignmentOverlapDetails }).details.conflicting_segment.id,
      'naming the segment that is standing there — the 16th onward is already spoken for',
    ).toBe(neighbourId)

    expect(
      await segmentsOf(world.contractId),
      'both segments are exactly as they were: the first still ends at the 16th',
    ).toEqual(before)

    const required = await requiredHours(agent, world.contractId)
    expect(
      required.required.seconds,
      'and June is still 180 h — the refusal cost the man nothing and gave him nothing',
    ).toBe(SPLIT_JUNE_SECONDS)
  })
})

// ================================ the split that has no answer (PD-90, Q-P2-1)

/**
 * A `PUT` whose `valid_from` is the standing segment's OWN first day.
 *
 * Not in `gate.md`, not in `spec.md` §2.2, and not in any of the twenty-one cases above —
 * which is exactly why it is here. It was found by reading P2-T06's diff, not by a test,
 * and what it did was return `500 InternalServerError`: `findCoveringSegment` matches on
 * `valid_from <= date`, so the segment's own first day counts as "covering"; the shrink
 * then sets that segment's `valid_to` to its own `valid_from`; and migration 0200's
 * `pattern_assignment_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)` refuses
 * the empty range with SQLSTATE 23514 — a code nothing translated.
 *
 * It is reachable from R-5 by dragging a boundary onto the day the segment begins, and from
 * the desk by re-assigning a contract on the same day its current segment started, which is
 * what correcting a same-day mistake looks like.
 *
 * The shipped answer is `409 AssignmentOverlap` (PD-90): the requested segment overlaps the
 * standing one exactly, and the standing one cannot be shortened to nothing. Whether the
 * owner would rather have REPLACE-IN-PLACE is `Q-P2-1` in `STATUS.md` — a data-model
 * question, because replacing silently discards the fact that the first pattern was ever
 * assigned. This block defends the behaviour that ships either way: the request is refused
 * IN THE ENVELOPE, and nothing moves.
 */
describe('phase-2 gate · a PUT on the standing segment’s own first day', () => {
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

  it('is refused as an overlap — never a 500, and never an empty range', async () => {
    const before = await segmentsOf(world.contractId)
    expect(before, 'one open-ended segment, standing from the 1st').toEqual([
      {
        id: world.standingId,
        roster_pattern_id: world.a1Id,
        department_id: world.departmentId,
        valid_from: JUNE_FROM,
        valid_to: null,
      },
    ])

    const response = await agent
      .put('/api/assignments')
      .send({ ...splitRequest(world, world.b1Id), valid_from: JUNE_FROM })

    expect(
      response.status,
      'the envelope, not the constraint: a 500 here is the CHECK reaching the caller raw',
    ).toBe(409)
    expect((response.body as { code: string }).code).toBe(DOMAIN_ERROR_CODES.AssignmentOverlap)
    expect(
      (response.body as { details: AssignmentOverlapDetails }).details.conflicting_segment.id,
      'naming the segment that is standing there — the one it was asked to split at its own start',
    ).toBe(world.standingId)

    expect(
      await segmentsOf(world.contractId),
      'and nothing moved: no empty range, no second row, no shortened first row',
    ).toEqual(before)
  })
})
