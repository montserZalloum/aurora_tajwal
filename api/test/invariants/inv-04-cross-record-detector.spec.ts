import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  createDuplicateDetector,
  createInternalTransferService,
  createPayrollRunService,
} from '../../src/money/payroll/index.js'
import { ownerPool } from '../setup.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedInternalTransferFixture,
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
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createDuplicateDetector()` throws
 *   `owedBy('DuplicateDetector', 'P5-T14')` — the detector does not exist yet — and
 *   the second case's `createInternalTransferService()` throws
 *   `owedBy('InternalTransferService', 'P5-T14')`. Both reds name the owing task.
 * - **Reaches the writer.** The duplicate is the SUBJECT: the fixture seeds two
 *   contracts of one person and the same day's hours on two attendance records. The
 *   queue item is the OUTCOME of the detector, never written by the fixture.
 * - **Golden not from the SUT.** No money. The kind `cross_statement_duplicate` is
 *   the migration's own vocabulary (`0500:84`, re-listed at `0500:74-88`) and spec
 *   §2.20's (`spec.md:622-624`).
 * - **Negative control is reachable.** The second case seeds a DRAFT
 *   `internal_transfer` over the SAME person and calls `apply()` — the move is
 *   exactly what makes the forbidden `cross_statement_duplicate` reachable, so the
 *   «opens none» branch can fail.
 * - **Pins sourced.** `cross_statement_duplicate`: `0500:84`. The move-not-copy rule:
 *   spec §2.15 (`spec.md:583-585`), `requirements.md:321` (BR-18). Spec §2.20
 *   (`spec.md:622-624`).
 * - **Tenancy probe: N/A.** No route; services only.
 *
 * ## CONTRADICTION (PD-190, reported not papered over)
 * The brief names `createDuplicateDetector().scan(period, ctx)`. The barrel exports
 * `DuplicateDetector.detect(input: { periodRef }, ctx)`
 * (`api/src/money/payroll/index.ts:447-449`) — there is no `scan`, and inventing one
 * would be a TypeScript error, not a red test. This spec spends `detect` and records
 * the drift.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv04-detector',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv04-cross-record-detector',
}

/** The one day both contracts worked — the same hours on two records. */
const SHARED_DAY = 14

async function seedTwoContractsOneDay(): Promise<{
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
    workedDays: [SHARED_DAY],
  })
  // A SECOND contract of the SAME person at a DIFFERENT site/department — the
  // cross-statement shape. `seedOrgFixture({n: 2})` keeps the two posts from colliding
  // on `employment_contract_no_same_post_overlap` (a fixture error, not a red).
  const secondOrg = await seedOrgFixture({ n: 2 })
  const second = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    workedDays: [SHARED_DAY],
    personId: first.person.id,
    org: secondOrg,
  })
  // PD-673 §12.2 rebased this detector's second half from «equal payable seconds on two
  // records» to «two of the person's EFFECTIVE SEGMENTS OVERLAP in time across two of their
  // contracts» (study §12.2, `duplicates/detector.ts`). Equal seconds were the wrong test —
  // a legitimate cross-contract SPLIT SHIFT has equal-length halves and must raise nothing
  // (D7/R1) — so the fixture now seeds what the detector actually reads: the same eight
  // clock hours attributed to BOTH contracts on the shared day.
  return {
    firstContractId: first.contract.id,
    secondContractId: second.contract.id,
    personId: first.person.id,
    firstDepartmentId: first.department.id,
    secondDepartmentId: second.department.id,
  }
}

/**
 * Two spans that OVERLAP by four hours — 08:00→16:00 on one contract, 12:00→20:00 on the
 * other. The starts must differ because `punch_pair_one_manual_per_person_start` is
 * `(person_id, entry_date, in_at) WHERE in_event_id IS NULL`, which is what keeps a person
 * from holding two identical starts on a day; 12:00 is a different start and still a
 * genuine four-hour double-count of the same person.
 */
async function seedOverlappingSegments(
  personId: string,
  firstContractId: string,
  secondContractId: string,
): Promise<void> {
  const spans = [
    { contractId: firstContractId, from: 8, to: 16 },
    { contractId: secondContractId, from: 12, to: 20 },
  ]
  for (const span of spans) {
    const contractId = span.contractId
    const day = `2026-05-${String(SHARED_DAY).padStart(2, '0')}`
    const id = `inv04-seg-${contractId}`
    await ownerPool().query(
      `INSERT INTO punch_pair
         (id, in_at, out_at, entry_date, duration_seconds, pairing_method, origin,
          person_id, employment_contract_id, held_by_item_id)
       VALUES ($1, $2::timestamptz, $3::timestamptz, $4::date,
               EXTRACT(EPOCH FROM ($3::timestamptz - $2::timestamptz))::int,
               'state_machine', 'device', $5, $6, NULL)
       ON CONFLICT (id) DO NOTHING`,
      [
        id,
        `${day}T${String(span.from).padStart(2, '0')}:00:00+03`,
        `${day}T${String(span.to).padStart(2, '0')}:00:00+03`,
        day,
        personId,
        contractId,
      ],
    )
  }
}

/** Runs one department's May period so its slip exists (a transfer applies against SLIPS, PD-398). */
async function runDepartment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
  await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
}

describe('INV-4 · the cross-record detector (detective by design)', () => {
  it('opens cross_statement_duplicate for the same hours on two records with no transfer (RED: P5-T14 owes DuplicateDetector)', async () => {
    const world = await seedTwoContractsOneDay()
    await seedOverlappingSegments(world.personId, world.firstContractId, world.secondContractId)

    // RED HERE: `createDuplicateDetector()` throws
    // `DuplicateDetector is not implemented yet — P5-T14 owes it`.
    const detector = createDuplicateDetector()
    const { queueItemIds } = await detector.detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds.length, 'the same hours on two records is a duplicate to review').toBeGreaterThan(0)

    const { rows: items } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE id = ANY($1::text[])`,
      [queueItemIds],
    )
    expect(items.map((row) => row.kind)).toContain('cross_statement_duplicate')
  })

  it('opens NONE once the same hours are moved by an applied internal_transfer', async () => {
    const { personId, firstContractId, secondContractId, firstDepartmentId, secondDepartmentId } =
      await seedTwoContractsOneDay()
    // Both departments' Mays have run: the same record-hours sit on two payable lines.
    await runDepartment(firstDepartmentId)
    await runDepartment(secondDepartmentId)
    // The overlapping segments are seeded AFTER the runs on purpose. PD-661's money gate
    // refuses a run whose two contracts hold overlapping segments — a correct refusal, and
    // not what this spec is about. The detector is a DETECTIVE that runs on settled data
    // (PD-398: a transfer applies against slips), so the conflict it reviews exists only
    // after the slips it reviews are written.
    await seedOverlappingSegments(personId, firstContractId, secondContractId)

    // The negative control's reachability: a DRAFT transfer over the same person
    // explains nothing — only an APPLIED one does (spec §2.20, PD-398).
    const transfer = await seedInternalTransferFixture({
      personId,
      kind: 'نقل_department_hours',
      fromRef: { department_id: firstDepartmentId, period: P5_PERIOD_MAY, person_id: personId },
      toRef: { department_id: secondDepartmentId, period: P5_PERIOD_MAY, person_id: personId },
      hoursSeconds: 8 * 3600,
      reason: 'نقل ٨ ساعات بين كشفين لنفس الشخص',
    })
    const before = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(before.queueItemIds.length, 'a draft transfer is not yet a move').toBeGreaterThan(0)

    await createInternalTransferService().apply(transfer.id, CTX)

    const detector = createDuplicateDetector()
    const { queueItemIds } = await detector.detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds, 'a move is not a duplicate').toEqual([])
  })
})
