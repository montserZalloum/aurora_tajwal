import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'
import type { AssignmentOverlapDetails, PutAssignmentResult } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { witnessMashaqbeh } from '../fixtures/p1/index.js'
import {
  PLAN_FROM,
  PLAN_TO,
  seedAssignmentFixture,
  seedContractFixture,
  seedPatternFixture,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * INV-3 — "no two pattern assignments overlap for one contract" (PRD §3.3, `PRD-INV-3`).
 *
 * gate.md §2, the row this file is named in, verbatim:
 *
 *   > inserting a second segment overlapping an existing one for the same contract raises
 *   > the `EXCLUDE` violation; the API returns `409 AssignmentOverlap` with the conflicting
 *   > segment; an open-ended segment (`valid_to NULL`) blocks every later start; adjacent
 *   > segments (`[1st, 16th)` + `[16th, ∞)`) are accepted
 *
 * **Which half is green today.** The DATABASE half — every `describe` below except the
 * last — passes now: migration 0200 declares
 * `EXCLUDE USING gist (employment_contract_id WITH =, daterange(valid_from, valid_to, '[)')
 * WITH &&)` and the refusal is real before any TypeScript sees it. The **API half** —
 * `INV-3 · PUT /api/assignments` at the bottom — is RED UNTIL P2-T06, which builds
 * `assignment.service.ts` and the `PUT /assignments` route; today the router matches
 * nothing and answers 404. That asymmetry is deliberate and is the whole point of the row:
 * the constraint already stops the wrong data, and what is still missing is the answer R-5
 * can draw — «nothing moved, and here is what is standing there».
 *
 * **The corpus failure this is about.** FR-ROS-3c: an employee's month is the SUM OF HIS
 * SEGMENTS, never an `(employee, month) → pattern` field, because that model cannot express
 * a mid-month flip for one man at all (goal G4). The moment the month becomes a set of
 * dated segments, two of them can claim the same day — and then المطلوب for that month is
 * whichever segment the walk in spec §2.4 happened to read first. Nothing raises, nothing
 * is logged, and one man's hours are wrong by one pattern's day for as long as the two rows
 * both stand. B5 is the ordinary shape of this: GAS1 through May, GAS2 from 1 June, two
 * segments meeting at the 1st. Get the boundary convention wrong by one day in either
 * direction and you have either a silent double-claim or a hole.
 *
 * **The case the customer actually described**, and the one most likely to be got wrong:
 * «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1) — a segment is OPEN-ENDED by
 * default. `daterange(valid_from, NULL)` is unbounded ABOVE, so one open segment blocks
 * every later start until somebody closes it. An implementation that stored an open segment
 * as `[valid_from, 'infinity')` would still be right; one that stored it as a bare
 * `valid_from` with the upper bound left out of the exclusion key would accept every later
 * segment silently. So this file both attempts the blocked start AND closes the segment and
 * watches the same insert go through — the refusal has to be about the unbounded upper
 * bound and about nothing else.
 *
 * **Half-open, everywhere.** `[valid_from, valid_to)` (CONVENTIONS §3, PD-64). Adjacent
 * segments TOUCH: `[2026-05-01, 2026-05-16)` and `[2026-05-16, ∞)` share zero days and both
 * live. A closed upper bound would refuse that pair, and refusing it is not a cosmetic
 * defect — it is what makes an ordinary month-boundary re-assignment impossible to record,
 * which is exactly what the convention exists to prevent. Its mirror is asserted beside it:
 * one day earlier, `[2026-05-15, ∞)`, DOES collide.
 *
 * Every attempt below goes through `ownerPool()`, the most privileged connection this
 * harness has. A refusal that survives the owner is a refusal no service account and no
 * migration typo can talk its way past.
 */

/** pg's exclusion_violation, and the constraint 0200 names — asserted, so a FK or a trigger
 * failure can never be mistaken for the overlap refusal this file is about. */
const EXCLUSION_VIOLATION = '23P01'
const NO_OVERLAP_CONSTRAINT = 'pattern_assignment_no_overlap'

/** The May story (B5's shape): GAS1 standing, GAS2 arriving. */
const MAY_FROM = '2026-05-01'
/** gate.md's own adjacency date — «`[1st, 16th)` + `[16th, ∞)`». */
const MAY_MID = '2026-05-16'
/** The LAST day `[2026-05-01, 2026-05-16)` covers. One day earlier than the adjacency, and
 * therefore the day a second segment may NOT start on. */
const MAY_LAST_COVERED = '2026-05-15'
const JUNE_FROM = '2026-06-01'
const JUNE_MID = '2026-06-15'
const JULY_FROM = '2026-07-01'
/** Before the standing segment begins: a range that reaches BACK into it (see the API
 * describe for why this, and not a date inside the segment, is the overlap case). */
const APRIL_FROM = '2026-04-01'

/** The two rosters. Codes, not shapes: this file asserts nothing about hours. */
const GAS1_CODE = 'GAS1'
const GAS2_CODE = 'GAS2'

/** The Arabic block — `message_ar` must be Arabic, not a second copy of the English. */
const ARABIC = /[؀-ۿ]/

type Segment = {
  id: string
  roster_pattern_id: string
  department_id: string | null
  valid_from: string
  valid_to: string | null
}

type World = {
  contractId: string
  personId: string
  departmentId: string | null
  siteId: string
  gas1Id: string
  gas2Id: string
}

/**
 * One contract and two rosters to move it between. The patterns carry NO `pattern_day`
 * rows on purpose: INV-3 is a statement about RANGES, and a fixture that also seeded a
 * month of hours would let a failure here be read as an arithmetic problem.
 */
async function buildWorld(): Promise<World> {
  const contract = await seedContractFixture()
  const gas1 = await seedPatternFixture({
    n: 1,
    code: GAS1_CODE,
    nameAr: 'الغاز — الطاقم الأول',
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    periodKind: 'yearly_plan',
    periodStart: PLAN_FROM,
    periodEnd: PLAN_TO,
  })
  const gas2 = await seedPatternFixture({
    n: 2,
    code: GAS2_CODE,
    nameAr: 'الغاز — الطاقم الثاني',
    siteId: contract.siteId,
    departmentId: contract.departmentId,
    periodKind: 'yearly_plan',
    periodStart: PLAN_FROM,
    periodEnd: PLAN_TO,
  })
  return {
    contractId: contract.id,
    personId: contract.personId,
    departmentId: contract.departmentId,
    siteId: contract.siteId,
    gas1Id: gas1.id,
    gas2Id: gas2.id,
  }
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

/** Counts come back from pg as STRINGS (the type-parser override in `platform/db`). */
async function segmentCount(employmentContractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM pattern_assignment WHERE employment_contract_id = $1',
    [employmentContractId],
  )
  return Number(rows[0]?.count ?? '0')
}

describe('INV-3 · the database refuses a second segment over the same days', () => {
  let world: World

  // Per TEST, not per file: `test/setup.ts` truncates in a `beforeEach`.
  beforeEach(async () => {
    world = await buildWorld()
  })

  it('raises 23P01 on pattern_assignment_no_overlap when a segment lands inside a standing one', async () => {
    const standing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: MAY_FROM,
      validTo: JUNE_FROM,
      reason: 'الطاقم الأول لشهر أيار',
    })

    // Half of May on GAS1 and half of June on GAS2 — the two ranges share 15 days, and on
    // each of those days المطلوب would be whichever segment the walk read first.
    await expect(
      seedAssignmentFixture({
        n: 2,
        employmentContractId: world.contractId,
        rosterPatternId: world.gas2Id,
        validFrom: MAY_MID,
        validTo: JUNE_MID,
        reason: 'إسناد متقاطع — يجب أن يُرفض',
      }),
      'two segments claiming the same day make المطلوب depend on read order, silently',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    // The SQLSTATE and the constraint name together, because a refusal from the department
    // trigger (`restrict_violation`) or a missing pattern (`23503`) would also have
    // rejected — and neither would mean this invariant holds.
    const after = await segmentsOf(world.contractId)
    expect(after, 'the refused segment left nothing behind').toHaveLength(1)
    expect(after[0]?.id).toBe(standing.id)
    expect(after[0]?.roster_pattern_id, 'the standing segment still names GAS1').toBe(world.gas1Id)
    expect(after[0]?.valid_to, 'and still ends where it did').toBe(JUNE_FROM)
  })

  it('accepts [1st, 16th) beside [16th, ∞) — and refuses the same pair one day earlier', async () => {
    // The convention under test, in both directions at once. `[from, to)` is half-open
    // (CONVENTIONS §3): the 16th is the first day NOT covered by the first segment, so the
    // pair touches and does not overlap. A closed upper bound would refuse the accepted
    // half below — and an ordinary month-boundary re-assignment (B5: GAS1 through May,
    // GAS2 from the 1st) would become unrecordable.
    await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: MAY_FROM,
      validTo: MAY_MID,
      reason: 'النصف الأول من أيار',
    })

    // The mirror FIRST, so the acceptance that follows cannot be read as "the constraint is
    // dead". The 15th is the last day the standing segment covers.
    await expect(
      seedAssignmentFixture({
        n: 2,
        employmentContractId: world.contractId,
        rosterPatternId: world.gas2Id,
        validFrom: MAY_LAST_COVERED,
        validTo: null,
        reason: 'يوم واحد قبل الحدّ — يجب أن يُرفض',
      }),
      'the 15th is still covered, so a segment starting there collides',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    await seedAssignmentFixture({
      n: 3,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas2Id,
      validFrom: MAY_MID,
      validTo: null,
      reason: 'النصف الثاني من أيار وما بعده',
    })

    const segments = await segmentsOf(world.contractId)
    expect(segments, 'adjacent segments both live — they touch, they do not overlap').toHaveLength(2)
    expect(segments.map((segment) => segment.valid_from)).toEqual([MAY_FROM, MAY_MID])
    expect(
      segments.map((segment) => segment.valid_to),
      'the first closes exactly where the second opens, and the second is open-ended',
    ).toEqual([MAY_MID, null])
    expect(segments.map((segment) => segment.roster_pattern_id)).toEqual([
      world.gas1Id,
      world.gas2Id,
    ])
  })
})

describe('INV-3 · an open-ended segment blocks every later start', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('refuses both a later open-ended start and a later closed one', async () => {
    // «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1). `valid_to NULL` is the
    // DEFAULT and `daterange(valid_from, NULL)` is unbounded above, so this one segment
    // owns every day from 2026-01-01 forward. Both attempts below are ordinary things a
    // planner would type, and both have to fail until somebody closes what is standing.
    const standing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'إسناد أولي مفتوح',
    })
    expect(standing.validTo, 'the fixture default is open-ended, as the customer described').toBeNull()

    await expect(
      seedAssignmentFixture({
        n: 2,
        employmentContractId: world.contractId,
        rosterPatternId: world.gas2Id,
        validFrom: JUNE_FROM,
        validTo: null,
        reason: 'بداية لاحقة مفتوحة — يجب أن تُرفض',
      }),
      'an unbounded segment already owns 1 June; a second open start would own it too',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    // And the closed variant, because "blocks every later start" must not quietly mean
    // "blocks every later OPEN start": a bounded June segment is inside the open one too.
    await expect(
      seedAssignmentFixture({
        n: 3,
        employmentContractId: world.contractId,
        rosterPatternId: world.gas2Id,
        validFrom: JUNE_FROM,
        validTo: JULY_FROM,
        reason: 'بداية لاحقة مغلقة — يجب أن تُرفض',
      }),
      'a bounded June segment lies wholly inside the unbounded one',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    const after = await segmentsOf(world.contractId)
    expect(after, 'two refusals, nothing written').toHaveLength(1)
    expect(after[0]?.id).toBe(standing.id)
    expect(after[0]?.valid_to, 'and the standing segment is still open-ended').toBeNull()
  })

  it('stops blocking the moment that segment is closed — the refusal is about the open upper bound', async () => {
    // The positive control for the case above. Without it, "the later start was refused"
    // is satisfied by a constraint that refuses EVERY second segment — including B5's
    // month boundary, which is the ordinary case and must work.
    //
    // Closing goes through `ownerPool()` here rather than through
    // `POST /assignments/{id}/close`: that endpoint does not exist until P2-T06 and this
    // case is about the CONSTRAINT, not about the route. INV-10 still holds — closing sets
    // `valid_to`, it never deletes the row.
    const standing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'إسناد أولي مفتوح',
    })

    await ownerPool().query('UPDATE pattern_assignment SET valid_to = $2::date WHERE id = $1', [
      standing.id,
      JUNE_FROM,
    ])

    await seedAssignmentFixture({
      n: 2,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas2Id,
      validFrom: JUNE_FROM,
      validTo: null,
      reason: 'الطاقم الثاني من حزيران',
    })

    const segments = await segmentsOf(world.contractId)
    expect(
      segments,
      'the same insert that was refused a moment ago is accepted once the day is free',
    ).toHaveLength(2)
    expect(segments.map((segment) => segment.valid_from)).toEqual([PLAN_FROM, JUNE_FROM])
    expect(segments.map((segment) => segment.valid_to)).toEqual([JUNE_FROM, null])
    expect(
      segments[0]?.id,
      'the closed segment is the same row, shortened — nothing was deleted (INV-10)',
    ).toBe(standing.id)
  })
})

describe('INV-3 · two contracts may overlap freely, including two of one person', () => {
  /** A3 زيد المشاقبة — monthly in «التعبئة», daily in «الشافطة», both live on the same day. */
  let mashaqbeh: Awaited<ReturnType<typeof witnessMashaqbeh>>
  let packingPatternId: string
  let suctionPatternId: string

  beforeEach(async () => {
    mashaqbeh = await witnessMashaqbeh()
    packingPatternId = (
      await seedPatternFixture({
        n: 11,
        code: 'PACK-M',
        nameAr: 'التعبئة — شهري',
        siteId: mashaqbeh.siteId,
        departmentId: mashaqbeh.packingDepartmentId,
        periodKind: 'yearly_plan',
        periodStart: PLAN_FROM,
        periodEnd: PLAN_TO,
      })
    ).id
    suctionPatternId = (
      await seedPatternFixture({
        n: 12,
        code: 'SUCT-D',
        nameAr: 'الشافطة — يوميات',
        siteId: mashaqbeh.siteId,
        departmentId: mashaqbeh.suctionDepartmentId,
        periodKind: 'yearly_plan',
        periodStart: PLAN_FROM,
        periodEnd: PLAN_TO,
      })
    ).id
  })

  it('lets one man hold two open-ended segments at once, one per contract per department', async () => {
    // Third meeting §3.1, the sentence migration 0200 quotes on the column itself: the same
    // person in two departments has TWO contracts, TWO segments, TWO rosters and TWO
    // independent computations. The exclusion key is `employment_contract_id`, not
    // `person_id` — key it on the man and زيد becomes unrepresentable, which is the exact
    // shape of the schema mistake that made the customer's two files irreconcilable.
    const packing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: mashaqbeh.monthlyContractId,
      rosterPatternId: packingPatternId,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'التعبئة — شهري',
    })
    const suction = await seedAssignmentFixture({
      n: 2,
      employmentContractId: mashaqbeh.dailyContractId,
      rosterPatternId: suctionPatternId,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'الشافطة — يوميات',
    })

    expect(
      [packing.personId, suction.personId],
      'one man, and both segments say so',
    ).toEqual([mashaqbeh.personId, mashaqbeh.personId])
    expect(
      [packing.departmentId, suction.departmentId],
      'two departments — migration 0200 holds each segment equal to its own contract',
    ).toEqual([mashaqbeh.packingDepartmentId, mashaqbeh.suctionDepartmentId])

    const packingSegments = await segmentsOf(mashaqbeh.monthlyContractId)
    const suctionSegments = await segmentsOf(mashaqbeh.dailyContractId)
    expect(packingSegments, 'the التعبئة segment lives').toHaveLength(1)
    expect(suctionSegments, 'and so does the الشافطة one, over the very same days').toHaveLength(1)
    expect([packingSegments[0]?.valid_from, suctionSegments[0]?.valid_from]).toEqual([
      PLAN_FROM,
      PLAN_FROM,
    ])
    expect(
      [packingSegments[0]?.valid_to, suctionSegments[0]?.valid_to],
      'both open-ended, both running forever, and neither blocks the other',
    ).toEqual([null, null])
  })

  it('still refuses a second segment on ONE of those contracts — the key is the contract', async () => {
    // The control that makes the case above mean something. If the constraint were simply
    // absent, both segments would have coexisted for that reason and not because they name
    // different contracts. So: two contracts overlap, and the SAME contract does not.
    await seedAssignmentFixture({
      n: 1,
      employmentContractId: mashaqbeh.monthlyContractId,
      rosterPatternId: packingPatternId,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'التعبئة — شهري',
    })
    await seedAssignmentFixture({
      n: 2,
      employmentContractId: mashaqbeh.dailyContractId,
      rosterPatternId: suctionPatternId,
      validFrom: PLAN_FROM,
      validTo: null,
      reason: 'الشافطة — يوميات',
    })

    await expect(
      seedAssignmentFixture({
        n: 3,
        employmentContractId: mashaqbeh.monthlyContractId,
        // His own department's pattern: a الشافطة pattern would be refused by the scope guard
        // (0311, PD-503) before the EXCLUDE could speak, and the overlap is the claim here.
        rosterPatternId: packingPatternId,
        validFrom: JUNE_FROM,
        validTo: null,
        departmentId: mashaqbeh.packingDepartmentId,
        reason: 'مقطع ثانٍ على نفس العقد — يجب أن يُرفض',
      }),
      'the exclusion key is (contract, range): two contracts overlap, one contract never does',
    ).rejects.toMatchObject({
      code: EXCLUSION_VIOLATION,
      constraint: NO_OVERLAP_CONSTRAINT,
    })

    expect(await segmentCount(mashaqbeh.monthlyContractId)).toBe(1)
    expect(await segmentCount(mashaqbeh.dailyContractId)).toBe(1)
  })
})

/**
 * The API half. RED UNTIL P2-T06 (`assignment.service.ts`, `PUT /assignments`): today the
 * router matches nothing and the envelope filter answers `404 NotFoundException`.
 *
 * WHY THE OVERLAP CASE REACHES BACKWARDS. Spec §2.2 gives `PUT /assignments` a second
 * behaviour: a `valid_from` INSIDE an existing segment SPLITS it — R-5's "drag to split",
 * one call, one transaction, two segments out. So the refusal cannot be demonstrated with a
 * date inside the standing segment; that date has a defined, different answer, and
 * `gates/p2/assignment-split-and-open-ended.spec.ts` owns it. The case here starts BEFORE
 * the standing segment and runs into it: there is no segment to split at 1 April, the range
 * still collides, and `409 AssignmentOverlap` is the only correct answer.
 */
describe('INV-3 · PUT /api/assignments answers 409 AssignmentOverlap, and moves nothing', () => {
  let app: TestApp
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('names the standing segment in details.conflicting_segment and leaves the table untouched', async () => {
    const standing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: MAY_FROM,
      validTo: null,
      reason: 'الطاقم الأول — مفتوح',
    })
    const before = await segmentsOf(world.contractId)
    expect(before, 'one segment stands before the request').toHaveLength(1)

    // `asStaff()` holds every permission: this file is about the invariant, not about
    // authorisation, and a 403 arriving in the middle of an overlap assertion tells nobody
    // anything useful. `api/test/authz/matrix*.spec.ts` owns the permission.
    const { agent } = await app.asStaff()
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.contractId,
      department_id: world.departmentId,
      roster_pattern_id: world.gas2Id,
      valid_from: APRIL_FROM,
      valid_to: JUNE_FROM,
      reason: 'إسناد يتقاطع مع مقطع قائم',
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
      'the EXCLUDE raised a 23P01; the API owes the caller a domain code, not a 500',
    ).toBe(DOMAIN_ERROR_CODES.AssignmentOverlap)

    // What R-5 draws beside the bar the user just dragged. "Overlap" on its own tells a
    // planner their drag failed and not WHAT it collided with — and the thing it collided
    // with is, by default, an open-ended segment that will block every later start too.
    expect(envelope.details.employment_contract_id).toBe(world.contractId)
    expect(
      envelope.details.conflicting_segment.id,
      'the row that is standing there, by id',
    ).toBe(standing.id)
    expect(envelope.details.conflicting_segment.roster_pattern_id).toBe(world.gas1Id)
    expect(
      envelope.details.conflicting_segment.pattern_code,
      'the code the planner recognises — an id alone is not something R-5 can render',
    ).toBe(GAS1_CODE)
    expect(envelope.details.conflicting_segment.valid_from).toBe(MAY_FROM)
    expect(
      envelope.details.conflicting_segment.valid_to,
      'open-ended, which is WHY it blocks — the detail the user needs to act on',
    ).toBeNull()

    // The envelope conventions (CONVENTIONS §4), which a hand-thrown 409 tends to skip.
    expect(envelope.message_ar, 'the operator reads Arabic first').toMatch(ARABIC)
    expect(envelope.message_ar).not.toBe(envelope.message_en)
    expect(envelope.trace_id, 'every envelope carries one').toBeTruthy()
    const spoken = `${envelope.message_ar} ${envelope.message_en}`
    expect(spoken).toContain('الغاز — الطاقم الأول')

    // NOTHING MOVED. A 409 that half-applied the change — closing the standing segment and
    // then failing to open the new one — would leave the man with no roster at all from
    // 1 May, and المطلوب for May would silently become zero.
    const after = await segmentsOf(world.contractId)
    expect(after, 'the refusal wrote nothing and shortened nothing').toEqual(before)
    expect(await segmentCount(world.contractId), 'still exactly one segment').toBe(1)
    expect(after[0]?.roster_pattern_id, 'still GAS1').toBe(world.gas1Id)
    expect(after[0]?.valid_to, 'still open-ended').toBeNull()
  })

  it('opens an adjacent segment through the same endpoint — the 409 is about the overlap, not about PUT', async () => {
    // The control. Without it, an `assignment.service.ts` that answered 409 to every PUT
    // would pass the case above — and B5's month boundary, the ordinary case, would be
    // unrecordable through the API while the invariant reported green.
    const standing = await seedAssignmentFixture({
      n: 1,
      employmentContractId: world.contractId,
      rosterPatternId: world.gas1Id,
      validFrom: MAY_FROM,
      validTo: MAY_MID,
      reason: 'النصف الأول من أيار',
    })

    const { agent } = await app.asStaff()
    const response = await agent.put('/api/assignments').send({
      employment_contract_id: world.contractId,
      department_id: world.departmentId,
      roster_pattern_id: world.gas2Id,
      valid_from: MAY_MID,
      valid_to: null,
      reason: 'الطاقم الثاني من السادس عشر',
    })

    expect(response.status, response.text).toBeLessThan(300)
    const result = response.body as PutAssignmentResult
    expect(
      result.outcome,
      'the 16th is the first day the standing segment does NOT cover, so nothing is split',
    ).toBe('opened')

    const segments = await segmentsOf(world.contractId)
    expect(segments, 'two segments, meeting at the 16th').toHaveLength(2)
    expect(segments.map((segment) => segment.valid_from)).toEqual([MAY_FROM, MAY_MID])
    expect(segments.map((segment) => segment.valid_to)).toEqual([MAY_MID, null])
    expect(segments[0]?.id, 'the standing segment was not rewritten').toBe(standing.id)
    expect(segments.map((segment) => segment.roster_pattern_id)).toEqual([
      world.gas1Id,
      world.gas2Id,
    ])
    expect(
      result.segments.map((segment) => segment.id),
      'the response names the segment it opened, so R-5 can redraw without re-fetching',
    ).toContain(segments[1]?.id)
  })
})
