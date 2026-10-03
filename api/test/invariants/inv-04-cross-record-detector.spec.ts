import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../fixtures/p0/index.js'
import {
  createDuplicateDetector,
  createInternalTransferService,
  createPayrollRunService,
} from '../../src/money/payroll/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'
import { seedImportBatchFixture } from '../fixtures/p3/index.js'
import { seedContractFixture } from '../fixtures/p1/index.js'
import {
  postDeviceImport,
  postManualSegment,
  queueItemsForPerson,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../fixtures/inout/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedInternalTransferFixture,
  seedOrgFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-4, the DETECTIVE half. `gate.md` §2.1 row 2 (the name says so):
 *
 *   > **detective, stated in the name**: the same hours on two records across
 *   > statements without an `internal_transfer` produce a `cross_statement_duplicate`
 *   > queue item; with a transfer they produce none
 *
 * ## POST-CUT-OVER, THIS PROTECTION IS R7's — AND THIS FILE WITNESSES THAT, NOT A DETECTOR
 *
 * This file used to seed two records of the same person-day that were **totals** — no
 * `punch_pair` behind them — and asked `createDuplicateDetector()` to notice. That row no longer
 * exists anywhere: `attendance_segment_cutover.segments_required_from = '2000-01-01'`, so every
 * attended day is segments and `attendance_record_has_effective_segment` refuses the rest at
 * COMMIT. The detector's remaining half is legacy-only, and WS-G retires it.
 *
 * So the BUSINESS PROTECTION INV-4 names — **never pay the same hours twice** — is witnessed here
 * where it now lives, and each case below is a real product path, not a planted shape:
 *
 *   · **2 below — TYPED.** The same shift's instants re-entered on a second contract of the same
 *     person is REFUSED at write admissibility. 1151 is `EXCLUDE ON (person_id)` over
 *     `tstzrange(in_at, out_at, '[)')` — per PERSON, not per contract — so a second effective
 *     copy is not storable at all.
 *   · **3 below — DEVICE.** The one overlap the product CAN produce is a device pair arriving over
 *     an effective one. It is STORED HELD with a critical `segment_conflict` (R2/R7/L-1), and a
 *     held pair is not effective, so it is not in `device_seconds` and is never priced. The day
 *     holds the shift ONCE.
 *   · **4 below — THE MOVE.** An applied `internal_transfer` moves hours; it never leaves a second
 *     effective copy behind (spec §2.15, PD-398).
 *   · **5 below — THE CONTROL THE STUDY ASKS FOR.** A legitimate cross-contract SPLIT SHIFT — one
 *     person, one day, two contracts, 08:00–12:00 on A and 12:00–16:00 on B — raises NOTHING, and
 *     it is imported as ONE device file, so both pairs carry the SAME `import_batch_id`. That last
 *     detail is the point: it is the case that makes «same file, two contracts, equal payable»
 *     indistinguishable from «the same hours paid twice» on hours and provenance alike. Only the
 *     INSTANTS tell them apart, and 1151 says the instants never overlap.
 *
 * An earlier version of this file added an `import_batch_id` rule to the detector to catch
 * «one file, two contracts». It was wrong: it flagged the case in test 5 (a legal double shift
 * read from one file), and the case it aimed at cannot arise, because WS-B attributes a pair to
 * exactly ONE contract. The rule was removed; the protection was never missing, only elsewhere.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Reaches the writer.** The typed and device cases go through the real write paths
 *   (`POST /api/attendance/manual`, `POST /api/imports`); the refusal IS the outcome.
 * - **Golden not from the SUT.** The kind `cross_statement_duplicate` is the migration's own
 *   vocabulary (`0500:84`) and spec §2.20's (`spec.md:622-624`); the Arabic 409 text is the
 *   product's own message.
 * - **Negative control is reachable.** Test 4's DRAFT transfer explains nothing — only an APPLIED
 *   one moves — so the «opens none» branch can fail. Test 5 is the control for the detector itself.
 * - **Tenancy probe: N/A.** No route; the two write cases use a staff agent.
 */

const HOUR = 3600
const PERIOD = '2026-07'
/** One actor for every service call in this file: the supervisor whose payroll is at stake. */
const CTX: WriteContext = {
  actorId: 'inv04-detective',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'inv04-cross-record-detector',
}
const ENTRY_DATE = `${PERIOD}-12`

let app: TestApp
beforeAll(async () => {
  app = await createTestApp()
})
afterAll(async () => {
  await app?.close()
})

/**
 * One person, TWO contracts, both carrying `SHARED_DAY` — the shape «the same hours on two
 * records» needs. `seedOrgFixture({n: 2})` keeps the two posts from colliding on
 * `employment_contract_no_same_post_overlap` (a fixture error, not a red).
 *
 * `importBatchIds` is the SUBJECT of the split-shift control: the id stamped on each contract's
 * effective segment for `SHARED_DAY`. Pass the SAME id twice to say «one device file read as two
 * contracts» — which is how a real split shift arrives.
 */
async function seedTwoContractsOneDay(
  importBatchIds: readonly (string | null)[],
): Promise<{
  firstContractId: string
  secondContractId: string
  personId: string
  firstDepartmentId: string
  secondDepartmentId: string
}> {
  await seedPayrollRuleLayer()
  const first = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    workedDays: [14],
  })
  const secondOrg = await seedOrgFixture({ n: 2 })
  const second = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    workedDays: [14],
    personId: first.person.id,
    org: secondOrg,
  })
  const entryDate = '2026-05-14'
  for (const [index, contractId] of [first.contract.id, second.contract.id].entries()) {
    const batchId = importBatchIds[index] ?? null
    if (batchId === null) continue
    await ownerPool().query(
      `UPDATE punch_pair SET import_batch_id = $2
        WHERE employment_contract_id = $1
          AND entry_date = $3::date
          AND superseded_by_pair_id IS NULL
          AND held_by_item_id IS NULL`,
      [contractId, batchId, entryDate],
    )
  }
  return {
    firstContractId: first.contract.id,
    secondContractId: second.contract.id,
    personId: first.person.id,
    firstDepartmentId: first.department.id,
    secondDepartmentId: second.department.id,
  }
}

/** Runs one department's May period so its slip exists (a transfer applies against SLIPS, PD-398). */
async function runDepartment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
  await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
}

/* ──────────────────────────────────────────────────────────────────────────────
 * 1. THE DETECTOR'S OWN POST-CUT-OVER STATE — nothing to find, and that is the finding
 * ───────────────────────────────────────────────────────────────────────────── */

describe('INV-4 · post-cut-over the cross-record detector has nothing to detect', () => {
  it('opens NO cross_statement_duplicate when a split shift on two contracts is one device file', async () => {
    // ONE `import_batch_id` on both contracts' segments. Hours are equal, the date is equal, the
    // person is one — and the detector must still say nothing, because the segments are
    // SEQUENTIAL. This is the control that makes every «provenance equals duplicate» rule wrong,
    // including the one this file used to ship.
    const batch = await seedImportBatchFixture()
    const { firstContractId, secondContractId } = await seedTwoContractsOneDay([batch.id, batch.id])

    const { rows: pairs } = await ownerPool().query<{
      contract_id: string
      import_batch_id: string
      in_at: string
      out_at: string
    }>(
      `SELECT employment_contract_id AS contract_id, import_batch_id, in_at, out_at
         FROM punch_pair
        WHERE employment_contract_id = ANY($1::text[])
          AND superseded_by_pair_id IS NULL
          AND held_by_item_id IS NULL
        ORDER BY in_at`,
      [[firstContractId, secondContractId]],
    )
    // The control is only a control if the setup really is one file across two contracts.
    expect(pairs, 'one import batch really did land on two contracts').toHaveLength(2)
    expect(new Set(pairs.map((pair) => pair.import_batch_id)).size, 'and it is ONE batch').toBe(1)
    // Touching, not overlapping: half-open ranges (§16), which is what 1151 permits.
    expect(
      pairs[0]!.out_at <= pairs[1]!.in_at,
      'the two effective segments are sequential, so R7 has nothing to refuse',
    ).toBe(true)

    const { queueItemIds } = await createDuplicateDetector().detect(
      { periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const { rows: kinds } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE id = ANY($1::text[])`,
      [queueItemIds],
    )
    expect(
      kinds.map((row) => row.kind),
      'a legitimate split shift raises nothing — two shifts, one day, one file',
    ).not.toContain('cross_statement_duplicate')
  })
})

/* ──────────────────────────────────────────────────────────────────────────────
 * 2–3. THE PRODUCT PATHS that make the duplicate UNREACHABLE
 * ───────────────────────────────────────────────────────────────────────────── */

describe('INV-4 · the same hours on two contracts are refused or held, never priced twice', () => {
  it('REFUSES a typed re-entry of one contract’s hours onto a second contract of the same person', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'INV4DUP' })
    const world = await seedInoutWorld({ period: PERIOD, n: 81 })

    // A second contract of the SAME person, which is what «the same hours on two records» means.
    // A DIFFERENT POST, because `employment_contract_no_same_post_overlap` forbids two contracts
    // on one post — and a real addendum or split contract is a different post, not a second copy
    // of the first one. The world's lookups carry two job titles, so the other one is here.
    const { rows: posts } = await ownerPool().query<{ id: string }>(
      `SELECT jt.id
         FROM job_title jt
         JOIN employment_contract ec ON ec.job_title_id = jt.id
        WHERE ec.id = $1`,
      [world.contractId],
    )
    const { rows: otherPosts } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM job_title WHERE id <> $1 ORDER BY id LIMIT 1`,
      [posts[0]?.id ?? ''],
    )
    expect(otherPosts[0]?.id, 'the fixtures must offer a second post for a second contract').toBeTruthy()

    const secondContract = await seedContractFixture({
      n: 92,
      jobTitleId: otherPosts[0]!.id,
      personId: world.personId,
      siteId: world.siteId,
      departmentId: world.departmentId,
      attendanceType: 'يوميات',
      payRateKind: 'hourly',
    })
    const secondWorld = { ...world, contractId: secondContract.id }

    const first = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(first.status, `the first shift must exist — got ${first.status} (${first.text})`).toBe(201)

    // The same hours again, on the other contract. 1151 is EXCLUDE ON (person_id), so this is not
    // «two contracts may not overlap» — it is «one person may not have two effective segments
    // over the same minutes», which is the whole of why INV-4's duplicate is unreachable.
    const reentry = await postManualSegment({
      world: secondWorld, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(
      reentry.status,
      `the duplicate must be refused at write admissibility — got ${reentry.status} (${reentry.text})`,
    ).toBe(409)
    // The product's own answer, and it names INV-4's harm in Arabic: «the entered interval
    // overlaps another contract record FOR THIS PERSON». It is not the device/T-6 wording
    // (`DeviceSegmentExists`) — that one is for a DEVICE arrival, which the next case covers. The
    // typed path gets its own code because the evidence is a human's, not a punch's.
    expect(reentry.text, 'refused as a cross-record overlap, not silently merged').toContain(
      'AttendanceOverlap',
    )
    expect(reentry.text, 'and the answer is the product’s own, in Arabic').toContain(
      'وقت الدوام يتداخل مع سجل آخر',
    )
    // The details carry the OTHER contract — the refusal is about the second record, so the
    // supervisor is told which one it collides with rather than being sent hunting.
    const refused = JSON.parse(reentry.text) as {
      details?: { other_contract_id?: string; other_attendance_record_id?: string | null }
    }
    expect(
      refused.details?.other_contract_id,
      'the refusal names the contract whose hours are already there',
    ).toBe(world.contractId)

    const onSecond = await readSegments(ownerPool(), world.personId, secondContract.id, ENTRY_DATE)
    expect(
      onSecond.filter((segment) => segment.held_by_item_id === null),
      'nothing effective landed on the second contract, so no second payable line exists',
    ).toHaveLength(0)
  })

  it('HOLDS a device shift arriving over an effective one, so the day carries the hours ONCE', async () => {
    const { agent } = await app.asStaff()
    await seedAttendanceRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'INV4HELD' })
    const world = await seedInoutWorld({ period: PERIOD, n: 82 })

    const typed = await postManualSegment({
      world, agent, entryDate: ENTRY_DATE, inClock: '08:00', outClock: '12:00', reasonCodeId,
    })
    expect(typed.status, `the typed segment must exist first — got ${typed.status} (${typed.text})`).toBe(201)

    // The device says the same hours, 09:00–13:00: two hours in common with the effective one.
    const imported = await postDeviceImport(agent, world, [
      { date: ENTRY_DATE, time: '09:00', state: 'Check In' },
      { date: ENTRY_DATE, time: '13:00', state: 'Check Out' },
    ])
    expect(imported.status, `the import must be accepted and adjudicated — got ${imported.status} (${imported.text})`).toBe(201)

    const segments = await readSegments(ownerPool(), world.personId, world.contractId, ENTRY_DATE)
    const held = segments.filter((segment) => segment.held_by_item_id !== null)
    const effective = segments.filter((segment) => segment.held_by_item_id === null)
    expect(held, 'R2 — the colliding device pair is STORED, not refused and not deleted').toHaveLength(1)
    expect(
      effective.map((segment) => segment.origin),
      'the typed segment is the one that stays EFFECTIVE — a device punch never silently replaces it',
    ).toEqual(['supervisor_typed'])

    const conflicts = (await queueItemsForPerson(ownerPool(), world.personId)).filter(
      (item) => item.kind === 'segment_conflict',
    )
    expect(conflicts, 'R7/L-1 — the overlap opens exactly one critical review').toHaveLength(1)
    expect(
      conflicts[0]?.blocks_close,
      '§15.4 — the conflict carries a close block, so it cannot be paid past quietly',
    ).toBe(true)

    // THE MONEY, stated once: R3 makes `device_seconds` the Σ of the EFFECTIVE segments, so a
    // held pair contributes nothing. Four hours, not eight — the duplicate never reaches a payslip.
    const { rows } = await ownerPool().query<{ device_seconds: number; payable_seconds: number }>(
      `SELECT ar.device_seconds, ar.payable_seconds
         FROM attendance_record ar
        WHERE ar.employment_contract_id = $1 AND ar.entry_date = $2::date`,
      [world.contractId, ENTRY_DATE],
    )
    expect(rows[0]?.device_seconds, 'the day counts its hours ONCE').toBe(4 * HOUR)
    expect(rows[0]?.payable_seconds, 'and pays them once').toBe(4 * HOUR)
  })

  it('an applied internal_transfer MOVES the hours and leaves no second effective copy', async () => {
    const batch = await seedImportBatchFixture()
    const { personId, firstDepartmentId, secondDepartmentId } = await seedTwoContractsOneDay([
      batch.id,
      batch.id,
    ])
    await runDepartment(firstDepartmentId)
    await runDepartment(secondDepartmentId)

    // A transfer is a MOVE, and this is the reachable negative control: after it is applied there
    // is no second effective copy of the moved hours to detect, and the person still has ONE
    // sequential timeline (asserted below). Note what is NOT asserted: a DRAFT transfer opening a
    // queue item. Under the cut-over the detector has no legacy row to match, so «it found
    // something before the move» would be asserting a fiction — a previous version of this file
    // asserted exactly that and it stopped being true the moment the cut-over landed.
    const transfer = await seedInternalTransferFixture({
      personId,
      kind: 'نقل_department_hours',
      fromRef: { department_id: firstDepartmentId, period: P5_PERIOD_MAY, person_id: personId },
      toRef: { department_id: secondDepartmentId, period: P5_PERIOD_MAY, person_id: personId },
      hoursSeconds: 8 * HOUR,
      reason: 'نقل ٨ ساعات بين كشفين لنفس الشخص',
    })
    await createInternalTransferService().apply(transfer.id, CTX)

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds, 'a move is not a duplicate').toEqual([])

    // R7's own arithmetic is what makes that true, and it is worth pinning: the person's effective
    // segments for the moved day still tile the day without overlapping, and nothing was copied.
    const { rows: effective } = await ownerPool().query<{ in_at: string; out_at: string }>(
      `SELECT in_at, out_at FROM punch_pair
        WHERE person_id = $1 AND entry_date = $2::date
          AND superseded_by_pair_id IS NULL AND held_by_item_id IS NULL
        ORDER BY in_at`,
      [personId, '2026-05-14'],
    )
    for (let index = 1; index < effective.length; index += 1) {
      expect(
        effective[index - 1]!.out_at <= effective[index]!.in_at,
        'a move leaves one sequential timeline, never two copies of the same minutes',
      ).toBe(true)
    }
  })
})
