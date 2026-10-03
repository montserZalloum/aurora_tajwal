import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedBillingReadyContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture, seedPayrollRuleLayer, P5_PERIOD_MAY } from '../../fixtures/p5/index.js'
import {
  postDeviceImport,
  postManualSegment,
  postManualSegments,
  queueItemsForPerson,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { readCrossContractOverlapBlocksForRecords } from '../../../src/money/cross-contract-overlap-gate.js'
import { collectBlockers } from '../../../src/money/payroll/close/support.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { summarizeCrossContractIntervals } from '../../../src/operations/attendance/cross-contract-overlap.js'
import { liveCrossContractOverlap } from '../../../src/operations/attendance/cross-contract-overlap-live.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p4/person-day-overlap.spec.ts` — PD-673, after the 3 Oct owner ruling.
 *
 * ## THIS FILE IS NOT A CROSS-CONTRACT-OVERLAP GATE SPEC ANY MORE, AND THAT IS THE POINT
 *
 * The owner's IMMEDIATE cut-over — `attendance_segment_cutover.segments_required_from =
 * '2000-01-01'`, so that every attendance row in every environment is segment-backed and no
 * environment is grandfathered — settled what PD-661's overlap gate used to be for. R1 made the
 * attended day one or more segments, and 1151 made two EFFECTIVE segments of one person unable to
 * cover the same minutes:
 *
 *   `punch_pair_effective_segments_do_not_overlap` is `EXCLUDE ON (person_id)` over
 *   `tstzrange(in_at, out_at, '[)')`, deferrable — deliberately per PERSON and not per contract,
 *   which 1151's own comment (`:62-65`) records as subsuming the write-time cross-contract check.
 *
 * PD-661's gate reads each record's intervals as
 * `COALESCE(<effective segments>, manual_in_at / manual_out_at)`
 * (`cross-contract-overlap-live.ts:100-127`). So after the cut-over:
 *
 *   · the first branch cannot hold an overlap — the database refuses to store one;
 *   · the second branch needs a record with NO effective segment, and there is no such record in
 *     any environment, because the cut-over removed the hours-only model outright;
 *   · therefore the gate is **LEGACY-ONLY and cannot fire**, its own `COALESCE` fallback included.
 *
 * A previous version of this file kept it alive by planting legacy rows and moving the gate date
 * around the write. That was a path the product cannot reach, and the gate dance made the file
 * look covered while testing nothing: under the immediate cut-over there are no legacy rows in
 * ANY environment, so a test that creates one is asserting a fiction. It is gone, and nothing here
 * moves the gate.
 *
 * ## WHAT PROTECTS THE PERSON NOW IS R7, AND THIS FILE WITNESSES THAT
 *
 * The overlap that still exists is a device pair arriving over an effective one. It is STORED
 * HELD with a critical `segment_conflict`, and §15.4/§12.0 give it person-scoped consequences —
 * deliberately NOT a run-wide refusal, which is the defect this file's neighbours were rewritten
 * to pin. Below: the interval law on a person's own day across two contracts, 1151's refusal, the
 * held-and-conflicted overlap, and the close block being per DEPARTMENT-MONTH.
 *
 * ## THE COVERAGE MAP — the PD-661 money/close witnesses this file used to own
 *
 * | PD-661 asserted                                    | R7's equivalent, and where it lives |
 * |---------------------------------------------------|-------------------------------------|
 * | payroll run REFUSED while an overlap is open       | one person's slip HALTS, the run completes — `gates/inout/conflict-money.spec.ts:153` (with a second worker whose slip must be `computed`, so «P is halted» cannot pass by the whole run dying) |
 * | billing REFUSED / lines not written                | the contested record's billing lines HELD, `hold_reason = 'segment_conflict'`, released on a rerun — `gates/p7/segment-conflict-hold.spec.ts:109` |
 * | close REFUSED for the participating department     | `collectBlockers` carries the conflict for the department-month — `gates/inout/conflict-money.spec.ts:223`; the per-department boundary that PD-661 got wrong is witnessed HERE, below |
 * | a decision-only resolution is refused, an override cannot unblock the close | `gates/inout/conflict-money.spec.ts:294` |
 * | resolution releases the gates                      | both of the above rerun/resolve halves, and the release below |
 *
 * PD-661's own code is removed in WS-G. Until then it is defence in depth over a state no
 * environment has.
 */

const HOUR = 3600
const PERIOD = '2026-07'
const ENTRY_DATE = `${PERIOD}-12`

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

/** The record's id and the one number every reader in this file agrees on. */
async function recordFacts(recordId: string) {
  const { rows } = await ownerPool().query<{ id: string; legal_entity_id: string }>(
    `SELECT ar.id, ec.legal_entity_id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.id = $1`,
    [recordId],
  )
  expect(rows, 'the planted record must exist for the readers below to mean anything').toHaveLength(1)
  return rows[0]!
}

/**
 * `InoutWorld` deliberately carries no legal entity, so the ones the gates need are read off the
 * CONTRACT — which exists before any record does, unlike a record-derived read that would have to
 * be reordered around the first write in the test.
 */
async function legalEntityOfContract(contractId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ legal_entity_id: string }>(
    'SELECT legal_entity_id FROM employment_contract WHERE id = $1',
    [contractId],
  )
  expect(rows, 'the contract must exist before a gate can be asked about its legal entity').toHaveLength(1)
  return rows[0]!.legal_entity_id
}

/* ──────────────────────────────────────────────────────────────────────────────
 * 1. THE INTERVAL LAW, ON A DAY THAT CAN ACTUALLY EXIST
 * ────────────────────────────────────────────────────────────────────���───────── */

describe('PD-673 · one person, two contracts, one day — the interval law on real segments', () => {
  /**
   * A SPLIT SHIFT across two contracts: 08:00–12:00 on contract A, 12:00–16:00 on contract B.
   * Segments TOUCH, and half-open is what lets them touch (§16's back-to-back segments are legal,
   * and 1151 says so in its own words: a closed range would refuse every one of them).
   *
   * This is the shape the PD-661 witnesses were reaching for when they planted two overlapping
   * windows, and it is the shape a real person actually produces — a day split across an addendum
   * or a split contract. The union is the day, the sum is the contracts, and they are equal
   * because nothing overlaps. That equality IS the assertion the old file could not make.
   */
  it('a split shift across two contracts unions to the day, sums to the contracts, and opens no blocker', async () => {
    await seedPayrollRuleLayer()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture({ n: 71 })
    const lookups = await seedLookupsFixture({
      commercialContractId: org.commercialContractId,
      priceListStatus: 'active',
    })
    const person = await seedPersonFixture({ n: 71, ssEnrolled: false })

    const contractA = await seedBillingReadyContractFixture({
      lookups, n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId, jobTitleId: lookups.jobTitleIds[0]!, attendanceType: 'يوميات',
      payRateKind: 'hourly', payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: true,
    })
    const contractB = await seedBillingReadyContractFixture({
      lookups, n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId, jobTitleId: lookups.jobTitleIds[1]!, attendanceType: 'يوميات',
      payRateKind: 'hourly', payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: false,
    })
    await seedRosterCoverFixture({
      contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8, restWeekdays: [5],
    })

    // The instants are STATED, not derived: this witness is about the overlap law, and a derived
    // window would be the fixture's convention sliding the day to suit itself.
    const morning = await seedAttendanceRecordFixture({
      employmentContractId: contractA.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      payableSeconds: 4 * HOUR,
      segments: [{ inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T12:00:00+03:00` }],
    })
    const afternoon = await seedAttendanceRecordFixture({
      employmentContractId: contractB.id,
      departmentId: org.openDepartmentId,
      entryDate: ENTRY_DATE,
      payableSeconds: 4 * HOUR,
      segments: [{ inAt: `${ENTRY_DATE}T12:00:00+03:00`, outAt: `${ENTRY_DATE}T16:00:00+03:00` }],
    })

    await createClassificationRunner().run(
      { scope: 'person', ref: person.id, period: PERIOD },
      { actorId: 'pd661-interval', actorRole: 'system', realm: 'staff', requestId: 'pd661-interval' },
    )

    // The person-day. A person's day is a SEQUENCE, so union === sum, and the statutory split
    // is the ordinary 8-hour basic day with nothing over it.
    const { rows: personDays } = await ownerPool().query<{
      total_actual_seconds: number
      summed_contract_seconds: number
      interval_union_seconds: number | null
      overlap_seconds: number | null
      concurrency_check_kind: string
      statutory_basic_seconds: number
      statutory_overtime_seconds: number
    }>(
      `SELECT total_actual_seconds, summed_contract_seconds, interval_union_seconds, overlap_seconds,
              concurrency_check_kind, statutory_basic_seconds, statutory_overtime_seconds
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [person.id, ENTRY_DATE],
    )
    expect(personDays, 'the split day must produce a current person-day').toHaveLength(1)
    const day = personDays[0]!
    expect(day.total_actual_seconds, 'the day is 8 hours of work, split in two').toBe(8 * HOUR)
    expect(day.summed_contract_seconds, 'the two contracts account for the same 8 hours').toBe(8 * HOUR)
    expect(day.interval_union_seconds).toBe(8 * HOUR)
    expect(
      day.overlap_seconds,
      'union === sum is the whole of the interval law here: nothing was counted twice',
    ).toBe(0)
    expect(day.statutory_basic_seconds).toBe(8 * HOUR)
    expect(day.statutory_overtime_seconds, 'an 8-hour day has no statutory overtime').toBe(0)

    // And the gate itself, asked directly through its own reader, on the real data.
    const legalEntityId = org.legalEntityId
    const live = await liveCrossContractOverlap(ownerPool(), legalEntityId, person.id, ENTRY_DATE)
    expect(live.has_positive_overlap, 'two contracts on one day is ordinary, not an overlap').toBe(false)
    expect(live.overlap_seconds).toBe(0)
    expect(live.interval_union_seconds, 'the union is read off the SEGMENTS, and is 8 hours').toBe(8 * HOUR)
    expect(
      live.employment_contract_ids.toSorted(),
      'both contracts contribute — the reader saw the day whole',
    ).toEqual([contractA.id, contractB.id].toSorted())

    const blocks = await readCrossContractOverlapBlocksForRecords(
      ownerPool(), legalEntityId, [morning.id, afternoon.id],
    )
    expect(
      blocks,
      'a legal split shift must not open a money blocker. If this fails, the gate is still ' +
        'reading something post-cut-over that cannot overlap',
    ).toEqual([])
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 2. 1151 — WHY THE GATE CANNOT FIRE
 * ────────────────────────────────────────────────────────────────────────── */

describe('PD-673 R7 · two effective segments over the same minutes are not storable', () => {
  it('R7 refuses two EFFECTIVE segments of one person covering the same minutes', async () => {
    const world = await seedInoutWorld({ period: PERIOD, n: 72 })

    // One contract, two effective segments, two hours of shared minutes. This is the narrowest
    // form of the world PD-661 used to be built around, and the refusal IS the finding: 1151 is
    // why `overlap_seconds > 0` is unreachable and why the gate is legacy-only.
    await expect(
      seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        entryDate: ENTRY_DATE,
        payableSeconds: 8 * HOUR,
        segments: [
          { inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T12:00:00+03:00` },
          { inAt: `${ENTRY_DATE}T10:00:00+03:00`, outAt: `${ENTRY_DATE}T14:00:00+03:00` },
        ],
      }),
      'two effective segments of one person over 10:00–12:00 — R7’s exclusion is the whole of the answer',
    ).rejects.toThrow(/punch_pair_effective_segments_do_not_overlap/)
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 3. THE OVERLAP THE PRODUCT CAN PRODUCE
 * ───────────────────────────────────────────────────────────────────���────────── */

describe('PD-673 R7 · the reachable overlap is HELD with a critical segment_conflict, and PD-661 is blind to it', () => {
  it('holds the colliding device pair, opens exactly one critical conflict, and reports NO overlap', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661R7' })
    const world = await seedInoutWorld({ period: PERIOD, n: 73 })

    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    // The device contradicts it, and the two hours in common are the overlap PD-661 used to
    // block a whole run over.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const held = segments.filter((segment) => segment.held_by_item_id !== null)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)
    expect(held, 'R2 — the colliding device pair is STORED, not refused and not deleted').toHaveLength(1)
    expect(held[0]?.origin, 'R1 — holding a pair does not relabel it; «device» is who vouches').toBe('device')
    expect(
      effective.map((segment) => segment.origin),
      'the supervisor-typed segment is the one that stays EFFECTIVE — a device punch never ' +
        'silently replaces what a human typed',
    ).toEqual(['supervisor_typed'])

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    expect(items.filter((item) => item.kind === 'segment_conflict'), 'R7/L-1 — the overlap opens a review').toHaveLength(1)
    expect(
      items.filter((item) => item.kind === 'cross_contract_overlap'),
      '§12.0 — segment_conflict is deliberately NOT routed to PD-661’s overlap gate. It is a ' +
        'person-scoped halt (§15.4), and this is the assertion that keeps the two apart',
    ).toEqual([])

    // Now ask PD-661 directly, through its own reader, about the day that really exists.
    const { rows: meta } = await ownerPool().query<{ id: string; legal_entity_id: string }>(
      `SELECT ar.id, ec.legal_entity_id
         FROM attendance_record ar
         JOIN employment_contract ec ON ec.id = ar.employment_contract_id
        WHERE ar.person_id = $1 AND ar.employment_contract_id = $2 AND ar.entry_date = $3::date`,
      [world.personId, world.contractId, ENTRY_DATE],
    )
    expect(meta, 'the attended day must have a record for the gate to read').toHaveLength(1)

    const live = await liveCrossContractOverlap(ownerPool(), meta[0]!.legal_entity_id, world.personId, ENTRY_DATE)
    expect(
      live.has_positive_overlap,
      'the two hours of shared evidence are HELD, and a held pair is not effective — so PD-661 ' +
        'sees one clean day. It has to: §12.0 adds segment_conflict to the OTHER detectors on ' +
        'purpose, never to this one',
    ).toBe(false)
    expect(live.overlap_seconds).toBe(0)
    expect(live.interval_union_seconds, 'PD-661 reads the 4 typed hours, not the 4 device ones').toBe(4 * HOUR)

    const blocks = await readCrossContractOverlapBlocksForRecords(
      ownerPool(), meta[0]!.legal_entity_id, [meta[0]!.id],
    )
    expect(
      blocks,
      'the money gate must not open on a day the conflict path already holds — otherwise §15.4 ' +
        'and PD-661 would both block, twice, for one overlap',
    ).toEqual([])
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 4. THE CLOSE BLOCK IS PER DEPARTMENT-MONTH
 * ────────────────────────────────────────────────────────────────────────── */

describe('PD-673 R7 §15.4 · the block belongs to the contested department-month, and resolution releases it', () => {
  /**
   * This is the one PD-661 money witness with no R7 analogue anywhere in the suite, so it is
   * witnessed here. PD-661 was a WHOLE-RUN gate: one overlapping person stopped every department
   * in the run from closing. §15.4 moved to a person-scoped hold, and the boundary that replaced
   * the run-wide refusal is this: the conflict belongs to the department-month that contains the
   * contested day, and no other. A second department, in the same legal entity and the same month,
   * must close.
   *
   * `gates/inout/conflict-money.spec.ts` proves the block EXISTS. It does not prove where its
   * edge is, and the edge is the whole improvement.
   */
  it('blocks only the contested department-month, and the resolution releases exactly that one', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661DEPT' })
    const world = await seedInoutWorld({ period: PERIOD, n: 74 })
    // A second department in the SAME legal entity and the SAME month — the run-wide failure
    // needs a real neighbour, not a different org.
    const otherOrg = await seedOrgFixture({ n: 75 })

    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const conflict = (await queueItemsForPerson(ownerPool(), world.personId))
      .find((item) => item.kind === 'segment_conflict')
    expect(conflict, 'the conflict must be open for this assertion to mean anything').toBeDefined()

    const contested = await seedAccountingPeriodFixture({
      departmentId: world.departmentId, yearMonth: PERIOD, status: 'open',
    })
    const neighbour = await seedAccountingPeriodFixture({
      departmentId: otherOrg.openDepartmentId, yearMonth: PERIOD, status: 'open',
    })

    const legalEntityId = otherOrg.legalEntityId
    const record = await recordFacts(
      (await ownerPool().query<{ id: string }>(
        'SELECT id FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date',
        [world.personId, ENTRY_DATE],
      )).rows[0]!.id,
    )
    expect(
      record.legal_entity_id,
      'the neighbour department must be in the same legal entity as the contested day, or this ' +
        'proves nothing about a run',
    ).toBe(legalEntityId)

    const blockersFor = (departmentId: string) => collectBlockers(ownerPool(), {
      legal_entity_id: legalEntityId, department_id: departmentId, year_month: PERIOD,
    })
    const neighbourId = otherOrg.openDepartmentId

    const contestedBefore = (await blockersFor(world.departmentId)).map((b) => b.queue_item_id)
    expect(
      contestedBefore,
      '§15.4 — an open segment_conflict blocks the department-month that contains the contested day',
    ).toContain(conflict!.id)
    expect(
      (await blockersFor(neighbourId)).map((b) => b.queue_item_id),
      'THE POINT, and the reason R7 replaced PD-661: a neighbour department in the same month ' +
        'is NOT blocked. PD-661 refused the whole run, so one person closed nobody’s books',
    ).not.toContain(conflict!.id)

    // RELEASE through C4a's real route — `POST /api/punches/conflicts/{id}/resolve`,
    // `keep_approved` with a reason. Not a hand-written UPDATE: the release must go through the
    // path a supervisor actually uses, including the stamps it enforces.
    const resolved = await agent.post(`/api/punches/conflicts/${conflict!.id}/resolve`).send({
      resolution: 'keep_approved',
      reason_code_id: reasonCodeId,
      note: 'الاعتماد كما هو — التعارض من انطباع خاطئ',
    })
    expect(
      resolved.status,
      `C4a must resolve the conflict — got ${resolved.status} (${resolved.text})`,
    ).toBe(200)

    expect(
      (await blockersFor(world.departmentId)).map((b) => b.queue_item_id),
      'the resolution releases the department-month it was blocking — the gate that refused before',
    ).not.toContain(conflict!.id)
    expect(
      (await blockersFor(neighbourId)).map((b) => b.queue_item_id),
      'and the neighbour, which was never blocked, is unaffected by the resolution',
    ).not.toContain(conflict!.id)
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 5. THE SCENARIO TABLE, RE-EXPRESSED
 *
 * The old `it.each(SCENARIOS)` was five worlds and three of them were overlaps, which is
 * the whole of why it was red: `punch_pair_effective_segments_do_not_overlap` refuses to
 * store them. Only the worlds whose premise is NOT overlap survive the cut-over, and they
 * are re-expressed here on segment-backed data, with the arithmetic the old table asserted
 * (per-contract buckets, union, the statutory split) kept intact.
 * ────────────────────────────────────────────────────────────────────────── */

const NEXT_DAY = `${PERIOD}-13`

/** A two-contract day, both segments STATED, both records on the SAME entry_date. */
type LegitScenario = {
  name: string
  a: { inAt: string; outAt: string; seconds: number }
  b: { inAt: string; outAt: string; seconds: number }
  unionSeconds: number
}

const LEGIT_SCENARIOS: readonly LegitScenario[] = [
  {
    name: 'back-to-back handover: A 08:00–12:00, B 12:00–16:00',
    a: { inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T12:00:00+03:00`, seconds: 4 * HOUR },
    b: { inAt: `${ENTRY_DATE}T12:00:00+03:00`, outAt: `${ENTRY_DATE}T16:00:00+03:00`, seconds: 4 * HOUR },
    unionSeconds: 8 * HOUR,
  },
  {
    name: 'a real break between two shifts: A 08:00–12:00, B 16:00–20:00',
    a: { inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T12:00:00+03:00`, seconds: 4 * HOUR },
    b: { inAt: `${ENTRY_DATE}T16:00:00+03:00`, outAt: `${ENTRY_DATE}T20:00:00+03:00`, seconds: 4 * HOUR },
    unionSeconds: 8 * HOUR,
  },
  {
    // R1's shift grouping (§16, and `inout/shift-grouping.spec.ts:58`): a night shift split at
    // 00:00 keeps the after-midnight hours on the ROSTER day. So both records carry
    // `entry_date = ENTRY_DATE` while B's instants are on the next calendar day — which is the
    // only way a cross-midnight day is ONE person-day rather than two half-days.
    name: 'a night shift split at midnight: A 20:00–00:00, B 00:00–04:00 (+1 day)',
    a: { inAt: `${ENTRY_DATE}T20:00:00+03:00`, outAt: `${NEXT_DAY}T00:00:00+03:00`, seconds: 4 * HOUR },
    b: { inAt: `${NEXT_DAY}T00:00:00+03:00`, outAt: `${NEXT_DAY}T04:00:00+03:00`, seconds: 4 * HOUR },
    unionSeconds: 8 * HOUR,
  },
  {
    // 14 hours in one person-day, so the statutory split has something to do — and the
    // overtime is the person's, not either contract's, which is the point of a person-day.
    name: 'a long day across two contracts: A 08:00–16:00, B 16:00–22:00',
    a: { inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T16:00:00+03:00`, seconds: 8 * HOUR },
    b: { inAt: `${ENTRY_DATE}T16:00:00+03:00`, outAt: `${ENTRY_DATE}T22:00:00+03:00`, seconds: 6 * HOUR },
    unionSeconds: 14 * HOUR,
  },
]

describe('PD-673 · the scenarios that survive the cut-over, on segments', () => {
  it.each(LEGIT_SCENARIOS)('$name — buckets, union = sum, the statutory split, and no signal', async (scenario) => {
    await seedPayrollRuleLayer()
    await seedAttendanceRuleLayer()
    const n = 80 + LEGIT_SCENARIOS.indexOf(scenario)
    const org = await seedOrgFixture({ n })
    const lookups = await seedLookupsFixture({
      commercialContractId: org.commercialContractId, priceListStatus: 'active',
    })
    const person = await seedPersonFixture({ n, ssEnrolled: false })
    const contractA = await seedBillingReadyContractFixture({
      lookups, n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId, jobTitleId: lookups.jobTitleIds[0]!, attendanceType: 'يوميات',
      payRateKind: 'hourly', payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: true,
    })
    const contractB = await seedBillingReadyContractFixture({
      lookups, n: 2, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId, jobTitleId: lookups.jobTitleIds[1]!, attendanceType: 'يوميات',
      payRateKind: 'hourly', payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: false,
    })
    await seedRosterCoverFixture({
      contractIds: [contractA.id, contractB.id], period: PERIOD, hours: 8, restWeekdays: [5],
    })

    // BOTH records carry `entry_date = ENTRY_DATE` even where the instants are on the next
    // calendar day: that is R1's grouping, and it is what makes the cross-midnight case ONE day.
    const recordA = await seedAttendanceRecordFixture({
      employmentContractId: contractA.id, departmentId: org.openDepartmentId, entryDate: ENTRY_DATE,
      payableSeconds: scenario.a.seconds,
      segments: [{ inAt: scenario.a.inAt, outAt: scenario.a.outAt }],
    })
    const recordB = await seedAttendanceRecordFixture({
      employmentContractId: contractB.id, departmentId: org.openDepartmentId, entryDate: ENTRY_DATE,
      payableSeconds: scenario.b.seconds,
      segments: [{ inAt: scenario.b.inAt, outAt: scenario.b.outAt }],
    })

    await createClassificationRunner().run(
      { scope: 'person', ref: person.id, period: PERIOD },
      { actorId: 'pd661-scen', actorRole: 'system', realm: 'staff', requestId: 'pd661-scen' },
    )

    // PER-CONTRACT BUCKETS: each contract is priced from its OWN segment, and neither can be
    // inflated by the other's hours — R3, the day is the Σ of its segments.
    const { rows: records } = await ownerPool().query<{
      id: string; device_seconds: number; payable_seconds: number
    }>(
      `SELECT id, device_seconds, payable_seconds
         FROM attendance_record
        WHERE id = ANY($1::text[])`,
      [[recordA.id, recordB.id]],
    )
    expect(
      records.map((row) => row.device_seconds).toSorted((x, y) => x - y),
      'each record’s hours are its own segment, in whole seconds',
    ).toEqual([scenario.a.seconds, scenario.b.seconds].toSorted((x, y) => x - y))

    // THE PERSON-DAY: one person, one day, so union === sum, and the statutory split is the
    // person's — a 14-hour day is 8 basic + 6 overtime however many contracts carried it.
    const { rows: personDays } = await ownerPool().query<{
      total_actual_seconds: number
      summed_contract_seconds: number
      interval_union_seconds: number | null
      overlap_seconds: number | null
      statutory_basic_seconds: number
      statutory_overtime_seconds: number
    }>(
      `SELECT total_actual_seconds, summed_contract_seconds, interval_union_seconds, overlap_seconds,
              statutory_basic_seconds, statutory_overtime_seconds
         FROM person_day_classification
        WHERE person_id = $1 AND entry_date = $2::date AND superseded_at IS NULL`,
      [person.id, ENTRY_DATE],
    )
    expect(personDays, 'every legitimate two-contract day must produce a person-day').toHaveLength(1)
    const day = personDays[0]!
    expect(day.summed_contract_seconds).toBe(scenario.a.seconds + scenario.b.seconds)
    expect(day.interval_union_seconds, 'union === sum is the interval law for a sequence').toBe(scenario.unionSeconds)
    expect(day.overlap_seconds, 'nothing was counted twice').toBe(0)
    expect(day.total_actual_seconds).toBe(scenario.unionSeconds)
    expect(day.statutory_basic_seconds, 'the statutory day is 8 hours of basic').toBe(Math.min(scenario.unionSeconds, 8 * HOUR))
    expect(day.statutory_overtime_seconds).toBe(Math.max(scenario.unionSeconds - 8 * HOUR, 0))

    // NO SIGNAL, and no money block: a person with a split day is an ordinary person.
    expect(
      await queueItemsForPerson(ownerPool(), person.id),
      'a legitimate multi-contract day raises no review item of any kind — PD-661’s scenarios ' +
        'were the only thing that ever put one here',
    ).toEqual([])
    const live = await liveCrossContractOverlap(ownerPool(), org.legalEntityId, person.id, ENTRY_DATE)
    expect(live.has_positive_overlap).toBe(false)
    expect(
      await readCrossContractOverlapBlocksForRecords(
        ownerPool(), org.legalEntityId, [recordA.id, recordB.id],
      ),
    ).toEqual([])
  })

  // The old table's one surviving unit, kept verbatim in substance: the interval arithmetic is
  // whole-second, so a 0.4-second intersection is ZERO stored seconds and opens nothing.
  it('an intersection shorter than a second is zero stored seconds — the law is whole-second', () => {
    const summary = summarizeCrossContractIntervals([
      { employment_contract_id: 'A', intervals: [{ in_at: '2026-05-14T08:00:00.000Z', out_at: '2026-05-14T10:00:00.900Z' }] },
      { employment_contract_id: 'B', intervals: [{ in_at: '2026-05-14T10:00:00.500Z', out_at: '2026-05-14T11:00:00.000Z' }] },
    ])
    expect(summary.overlapSeconds).toBe(0)
    expect(summary.hasPositiveCrossContractOverlap).toBe(false)
  })

  // Old title: «keeps a single contract statutory total equal to its classified seconds».
  // Nothing about it needed an overlap, so it survives untouched — and it is the one assertion
  // that keeps the statutory split honest when a single contract IS the whole day.
  it('a single contract’s statutory total equals its own classified seconds', async () => {
    await seedPayrollRuleLayer()
    await seedAttendanceRuleLayer()
    const org = await seedOrgFixture({ n: 90 })
    const lookups = await seedLookupsFixture({
      commercialContractId: org.commercialContractId, priceListStatus: 'active',
    })
    const person = await seedPersonFixture({ n: 90, ssEnrolled: false })
    const contract = await seedBillingReadyContractFixture({
      lookups, n: 1, personId: person.id, siteId: org.siteId, departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId, jobTitleId: lookups.jobTitleIds[0]!, attendanceType: 'يوميات',
      payRateKind: 'hourly', payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: true,
    })
    await seedRosterCoverFixture({ contractIds: [contract.id], period: PERIOD, hours: 8, restWeekdays: [5] })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id, departmentId: org.openDepartmentId, entryDate: ENTRY_DATE,
      payableSeconds: 6 * HOUR,
      segments: [{ inAt: `${ENTRY_DATE}T08:00:00+03:00`, outAt: `${ENTRY_DATE}T14:00:00+03:00` }],
    })
    await createClassificationRunner().run(
      { scope: 'person', ref: person.id, period: PERIOD },
      { actorId: 'pd661-single', actorRole: 'system', realm: 'staff', requestId: 'pd661-single' },
    )
    const { rows } = await ownerPool().query<{
      basic_seconds: number; overtime_seconds: number
      statutory_basic_seconds: number; statutory_overtime_seconds: number
    }>(
      `SELECT dc.basic_seconds, dc.overtime_seconds,
              pdc.statutory_basic_seconds, pdc.statutory_overtime_seconds
         FROM day_classification dc
         JOIN person_day_classification pdc
           ON pdc.person_id = dc.person_id AND pdc.entry_date = dc.entry_date
        WHERE dc.person_id = $1 AND dc.entry_date = $2::date`,
      [person.id, ENTRY_DATE],
    )
    expect(rows, 'the day must be classified').toHaveLength(1)
    expect(
      rows[0]!.statutory_basic_seconds + rows[0]!.statutory_overtime_seconds,
      'the person’s statutory total is exactly what the day was classified as — no rounding, ' +
        'no withholding, and nothing borrowed from another contract',
    ).toBe(rows[0]!.basic_seconds + rows[0]!.overtime_seconds)
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 6. CROSS-MIDNIGHT, CLOSED MONTHS, AND TWO DEPARTMENTS
 *
 * The three remaining PD-661 money worlds, each re-expressed on the R7 mechanism. All three
 * go through the PRODUCT path — a typed segment and a device import — because that is the only
 * way an overlap exists at all after the cut-over.
 * ────────────────────────────────────────────────────────────────────────── */

describe('PD-673 R7 · a cross-midnight device arrival lands on ONE entry_date, decided by R1 grouping', () => {
  /**
   * The old «detects cross-midnight overlap on both entry dates» and «keeps an edge-window D+1
   * blocker live» asserted the same defect from two angles: that PD-661 opened items on BOTH
   * entry dates of a shift that runs past midnight, and had to keep the D+1 edge case alive
   * through three money gates to do it. Two items for one shift is itself the bug.
   *
   * §16's grouping settles it: a shift that runs past midnight is ONE day, on the roster day
   * whose window holds its start (`inout/shift-grouping.spec.ts:58`), and the device pair that
   * contradicts it is on that same day. So the conflict is ONE item, on ONE entry_date, and the
   * department-month it blocks is the one containing that date.
   */
  it('raises ONE critical conflict on the grouping entry_date, holds the device pair, and blocks that month', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661NIGHT' })
    const world = await seedInoutWorld({ period: PERIOD, n: 91 })

    // A night shift 20:00 → 04:00, typed by a supervisor. R1's own form: an `out_at` that reads
    // earlier than `in_at` already means the next day, so there is no flag to set here.
    const typed = await postManualSegments({
      world, agent, entryDate: ENTRY_DATE, reasonCodeId,
      segments: [{ in_at: '20:00', out_at: '04:00' }],
    })
    expect(typed.status, `the night shift must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    // The device says 23:00 → 02:00, which straddles midnight and contradicts the typed shift.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '23:00', state: 'Check In' },
      { date: NEXT_DAY, time: '02:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflicts = items.filter((item) => item.kind === 'segment_conflict')
    expect(
      conflicts,
      'ONE shift past midnight is ONE contested day — PD-661 opened an item on each entry ' +
        'date, and §16 says there is only one entry date here',
    ).toHaveLength(1)
    expect(
      conflicts[0]?.subject_ref.entry_date,
      'the conflict belongs to the ROSTER day whose window holds the shift’s start, not to the ' +
        'calendar day of the OUT punch',
    ).toBe(ENTRY_DATE)
    expect(
      items.filter((item) => item.kind === 'cross_contract_overlap'),
      'and PD-661 still opens nothing — the person-scoped path owns it',
    ).toEqual([])

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    expect(
      segments.filter((segment) => segment.held_by_item_id !== null),
      'the contradicting device pair is HELD and still stored — R2 never refuses or deletes evidence',
    ).toHaveLength(1)
    expect(
      segments.filter((segment) => segment.held_by_item_id === null).map((s) => s.origin),
      'the supervisor-typed night shift stays the effective evidence',
    ).toEqual(['supervisor_typed'])

    // The person-scoped gate: the month that contains the GROUPING date, and only that one.
    const period = await seedAccountingPeriodFixture({
      departmentId: world.departmentId, yearMonth: PERIOD, status: 'open',
    })
    const blockers = (await collectBlockers(ownerPool(), {
      legal_entity_id: await legalEntityOfContract(world.contractId),
      department_id: world.departmentId,
      year_month: PERIOD,
    })).map((b) => b.queue_item_id)
    expect(
      blockers,
      '§15.4 — the conflict blocks the department-month holding the contested day',
    ).toContain(conflicts[0]!.id)
    expect(period.id, 'the period row was needed for the assertion above to be about a real month').toBeTruthy()
  })
})

describe('PD-673 R7/PD-565 · late device evidence in a CLOSED month stays unattributed and raises nothing', () => {
  /**
   * The old «keeps a closed cross-midnight neighbour frozen» and «a proposed month stays frozen
   * until withdrawn» pinned that a frozen neighbour must not be woken by a neighbour's defect.
   * On the segment model the same rule is stronger and simpler, and `p3/re-012-…-closed-period`
   * already owns its mechanism: a closed month refuses ATTRIBUTION, so late device evidence is
   * kept as evidence with no contract, writes no record, and cannot be compared against anything
   * effective — therefore it cannot raise a conflict at all. The open month beside it still does.
   */
  it('a closed month raises NO conflict for the same arrival that raises one in an open month', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661CLOSED' })
    const world = await seedInoutWorld({ period: PERIOD, n: 92 })
    const CLOSED_MONTH = '2026-06'
    const closedDay = `${CLOSED_MONTH}-12`
    const closedNext = `${CLOSED_MONTH}-13`

    // Both months are typed FIRST, so the only difference between them is whether the period is
    // frozen. Everything else — the shift, the contradicting arrival, the hour of the day — is
    // identical, which is what makes this a control rather than two unrelated worlds.
    for (const day of [closedDay, ENTRY_DATE]) {
      const typed = await postManualSegment({
        world, agent, entryDate: day, inClock: '08:00', outClock: '12:00', reasonCodeId,
      })
      expect(typed.status, `the typed shift on ${day} must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    }

    const closer = await seedUser({ id: 'PD661-CLOSED-MONTH' })
    const closedPeriod = await seedAccountingPeriodFixture({
      departmentId: world.departmentId, yearMonth: CLOSED_MONTH, status: 'open',
    })
    await ownerPool().query(
      `UPDATE accounting_period
          SET status = 'closed', approved_by = $2, closed_at = now()
        WHERE id = $1`,
      [closedPeriod.id, closer.id],
    )
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId, yearMonth: PERIOD, status: 'open',
    })

    // The SAME arrival, into the closed month and then the open one.
    for (const [day, next] of [[closedDay, closedNext] as const, [ENTRY_DATE, NEXT_DAY] as const]) {
      const imported = await postDeviceImport(agent, world, [
        { date: day, time: '09:00', state: 'Check In' },
        { date: next, time: '13:00', state: 'Check Out' },
      ])
      expect(imported.status, `the import into ${day} must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    }

    const items = await queueItemsForPerson(ownerPool(), world.personId)
    const conflicts = items.filter((item) => item.kind === 'segment_conflict')
    expect(
      conflicts.map((item) => item.subject_ref.entry_date),
      'EXACTLY the open month’s day is contested. The closed month raised nothing: a frozen ' +
        'month refuses attribution, so the late pair has no contract to be compared against and ' +
        'no conflict can exist — which is why the old file needed a whole witness to keep a ' +
        'frozen neighbour quiet',
    ).toEqual([ENTRY_DATE])

    // And the mechanism, read directly: the late pair in the closed month is EVIDENCE with no
    // contract — not attendance, not a conflict, not deleted.
    const { rows: late } = await ownerPool().query<{
      in_at: string; employment_contract_id: string | null
    }>(
      `SELECT in_at, employment_contract_id FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date
        ORDER BY in_at`,
      [world.personId, closedDay],
    )
    expect(
      late.some((row) => row.employment_contract_id === null),
      'PD-565 — the late pair is kept as UNATTRIBUTED evidence: kept, and belonging to no grid ' +
        'cell, which is exactly why it cannot raise a conflict',
    ).toBe(true)
  })
})

describe('PD-673 R7 §15.4 · the block follows the CONFLICT, not the person — one department-month, even across two', () => {
  /**
   * The old «uses every pair for three contracts and blocks close in both participating
   * departments» asserted that two departments were blocked. That was not an accident of PD-661's
   * arithmetic — it was PD-661's NATURE: the gate refused the whole run, so a person with hours in
   * two departments stopped both from closing, whether or not the gate could tell which department
   * the overlap belonged to.
   *
   * §15.4 replaced that with a person-scoped hold on ONE item, and the item belongs to the
   * department that owns the contested day. This test pins what that actually means, because the
   * answer is not the comfortable one and is worth being explicit about:
   *
   *   · the department holding the contested shift IS blocked;
   *   · the OTHER department is NOT blocked, even though it carries a share of the very day that
   *     is contested — so it can close holding hours from a day the first department cannot close.
   *
   * That is a defensible reading of §15.4 (the block is a property of the contested record, and a
   * department must not be stopped by another department's dispute) and it is a REAL change from
   * PD-661. Whether the second department should also be held is an owner question, raised in the
   * lane report; it is not asserted here in either direction beyond what the product does.
   */
  it('blocks the department that owns the contested day, and not the second one the person worked', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'PD661TWODEPT' })
    const world = await seedInoutWorld({ period: PERIOD, n: 93 })
    const orgY = await seedOrgFixture({ n: 94 })
    const orgZ = await seedOrgFixture({ n: 95 })
    // `InoutWorld` carries no legal entity, so it is read off the person's own contract.
    const legalEntityId = await legalEntityOfContract(world.contractId)
    for (const org of [orgY, orgZ]) {
      expect(
        org.legalEntityId,
        'both neighbours must be in the same legal entity, or this is three unrelated runs',
      ).toBe(legalEntityId)
    }

    // RAISE THE CONFLICT FIRST, while this person has exactly ONE contract. With two live
    // contracts the device pair cannot be attributed to either without evidence, so the arrival
    // would arrive as `attribution_ambiguous` and the thing under test — the block's reach — would
    // never happen. The contested day is established, then department Y joins it below.
    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed shift must exist first — got ${typed.status} (${typed.text})`).toBe(201)
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: NEXT_DAY, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the device import must be accepted — got ${imported.status} (${imported.text})`).toBe(201)
    const conflict = (await queueItemsForPerson(ownerPool(), world.personId))
      .find((item) => item.kind === 'segment_conflict')
    expect(conflict, 'the conflict must be open for this assertion to mean anything').toBeDefined()

    // NOW department Y joins the same contested day: a second contract, a second department, a
    // share of the hours the person worked that day.
    const lookupsY = await seedLookupsFixture({
      commercialContractId: orgY.commercialContractId, priceListStatus: 'active',
    })
    const contractY = await seedBillingReadyContractFixture({
      lookups: lookupsY, n: 1, personId: world.personId, siteId: orgY.siteId,
      departmentId: orgY.openDepartmentId, workPackageId: orgY.workPackageId,
      jobTitleId: lookupsY.jobTitleIds[0]!, attendanceType: 'يوميات', payRateKind: 'hourly',
      payRate: '8.0000', effectiveFrom: '2026-01-01', isPrimary: false,
    })
    await seedRosterCoverFixture({ contractIds: [contractY.id], period: PERIOD, hours: 8, restWeekdays: [5] })
    await seedAttendanceRecordFixture({
      employmentContractId: contractY.id, departmentId: orgY.openDepartmentId, entryDate: ENTRY_DATE,
      payableSeconds: 4 * HOUR,
      segments: [{ inAt: `${ENTRY_DATE}T12:00:00+03:00`, outAt: `${ENTRY_DATE}T16:00:00+03:00` }],
    })

    for (const departmentId of [world.departmentId, orgY.openDepartmentId]) {
      await seedAccountingPeriodFixture({ departmentId, yearMonth: PERIOD, status: 'open' })
    }
    await seedAccountingPeriodFixture({
      departmentId: orgZ.openDepartmentId, yearMonth: PERIOD, status: 'open',
    })
    const blockersFor = (departmentId: string) => collectBlockers(ownerPool(), {
      legal_entity_id: legalEntityId, department_id: departmentId, year_month: PERIOD,
    }).then((list) => list.map((b) => b.queue_item_id))

    expect(
      await blockersFor(world.departmentId),
      'the department holding the contested shift is blocked',
    ).toContain(conflict!.id)
    expect(
      await blockersFor(orgY.openDepartmentId),
      'AND the second department is NOT — even though this person worked a share of the very day ' +
        'that is contested, and that share is sitting in Y’s books. This is where R7 deliberately ' +
        'parts company with PD-661, which refused the whole run and so blocked both. The block is ' +
        'a property of the contested RECORD and of its own department-month, which is defensible; ' +
        'whether Y should also be held is an owner question, and this assertion is here to make ' +
        'the edge visible rather than to bless it',
    ).not.toContain(conflict!.id)
    expect(
      await blockersFor(orgZ.openDepartmentId),
      'and a department nobody in this world works for is not blocked either',
    ).not.toContain(conflict!.id)
  })
})
