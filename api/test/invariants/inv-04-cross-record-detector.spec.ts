import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  createDuplicateDetector,
  createInternalTransferService,
  createPayrollRunService,
} from '../../src/money/payroll/index.js'
import { ownerPool } from '../setup.js'
import { seedImportBatchFixture } from '../fixtures/p3/index.js'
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
 * ## WHAT THE IMMEDIATE CUT-OVER DID TO THE SUBJECT (owner, 3 Oct 2026)
 *
 * This file used to seed two records of the same person-day that were **totals** — no
 * `punch_pair` behind them — and asked the detector to notice. That row no longer exists
 * anywhere: `attendance_segment_cutover.segments_required_from = '2000-01-01'`, so every
 * attended day is segments, and `attendance_record_has_effective_segment` refuses the rest
 * at COMMIT. Seeding the old subject was not a red for the right reason any more; it was a
 * red for a reason the product has since deleted.
 *
 * So the BUSINESS PROTECTION is restated, not dropped. What PRD-INV-4 protects is **the
 * same work being paid twice, across two records and two statements**. R7 removed one route
 * to that harm and left the other standing:
 *
 *   · **Gone (R7, migration 1151).** Two effective segments of one person covering the same
 *     minutes. The exclusion constraint refuses it and an overlapping device pair arrives
 *     HELD with a critical `segment_conflict` (`operations/attendance/segments/segment-arrival.ts`).
 *     A detector hunting for that would be dead code asserting an impossibility.
 *   · **Standing, and this is the file's subject.** The same *imported file* ingested twice —
 *     one `import_batch_id` attributed once to each of two contracts. The two segments are
 *     SEQUENTIAL, so 1151 is satisfied, both records are priced, and one shift is paid twice
 *     in two statements. Neither the constraint nor the arrival path raises it.
 *
 * The first case below is that. The second is the same state explained by an APPLIED
 * transfer (a move, not a copy). The THIRD is the negative control the study's own WS-F list
 * asks for — «a legitimate cross-contract split shift raises nothing» — and it is the control
 * that would fail if the detector compared durations instead of provenance.
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Reaches the writer.** The duplicate is the SUBJECT: the fixture seeds two contracts of
 *   one person and the same day's device evidence on two attendance records. The queue item is
 *   the OUTCOME of the detector, never written by the fixture.
 * - **Golden not from the SUT.** No money. The kind `cross_statement_duplicate` is the
 *   migration's own vocabulary (`0500:84`, re-listed at `0500:74-88`) and spec §2.20's
 *   (`spec.md:622-624`).
 * - **Negative control is reachable.** The second case seeds a DRAFT `internal_transfer` over
 *   the SAME person and calls `apply()` — the move is exactly what makes the forbidden
 *   `cross_statement_duplicate` reachable, so the «opens none» branch can fail.
 * - **Pins sourced.** `cross_statement_duplicate`: `0500:84`. The move-not-copy rule: spec
 *   §2.15 (`spec.md:583-585`), `requirements.md:321` (BR-18). Spec §2.20 (`spec.md:622-624`).
 * - **Tenancy probe: N/A.** No route; services only.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv04-detector',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv04-cross-record-detector',
}

/** The one day both contracts worked — the same device file priced twice. */
const SHARED_DAY = 14

/**
 * Two contracts of ONE person at DIFFERENT sites/departments, both carrying `SHARED_DAY`.
 * `seedOrgFixture({n: 2})` keeps the two posts from colliding on
 * `employment_contract_no_same_post_overlap` (a fixture error, not a red).
 *
 * `importBatchIds` is the SUBJECT of the first two cases: the ids stamped on each contract's
 * effective segment for `SHARED_DAY`. Pass the SAME id twice to say «one file, priced twice»;
 * pass two different ones (or none) to say «two shifts», which is the third case.
 */
async function seedTwoContractsOneDay(
  importBatchIds: readonly (string | null)[],
): Promise<{
  firstContractId: string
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

  // THE DUPLICATE IMPORT, stated as data. The fixture helper writes each day's segment with
  // `origin 'device'` and no `import_batch_id`, because a cohort that punched is not a file
  // that was imported — that is honest for the other 456-corpus callers. Here the statement IS
  // the subject, so the provenance is stamped on the pairs the two contracts already hold.
  // Nothing else about the day changes: same hours, same clocks, same two records.
  for (const [index, contractId] of [first.contract.id, second.contract.id].entries()) {
    const batchId = importBatchIds[index] ?? null
    if (batchId === null) continue
    await ownerPool().query(
      `UPDATE punch_pair SET import_batch_id = $2
        WHERE employment_contract_id = $1
          AND entry_date = $3::date
          AND superseded_by_pair_id IS NULL
          AND held_by_item_id IS NULL`,
      [contractId, batchId, `2026-05-${String(SHARED_DAY).padStart(2, '0')}`],
    )
  }

  return {
    firstContractId: first.contract.id,
    personId: first.person.id,
    firstDepartmentId: first.department.id,
    secondDepartmentId: second.department.id,
  }
}

/** Runs one department's May period so its slip exists (a transfer applies against SLIPS, PD-398). */
async function runDepartment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
  await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
}

describe('INV-4 · the cross-record detector (detective by design)', () => {
  it('opens cross_statement_duplicate when ONE imported statement is priced on two contracts', async () => {
    // The same device file, ingested once per contract. R7 cannot see it: the two segments are
    // sequenced, so no two effective segments of this person overlap.
    const batch = await seedImportBatchFixture()
    await seedTwoContractsOneDay([batch.id, batch.id])

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds.length, 'one file priced on two contracts is paid twice').toBeGreaterThan(0)

    const { rows: items } = await ownerPool().query<{ kind: string }>(
      `SELECT kind FROM review_queue_item WHERE id = ANY($1::text[])`,
      [queueItemIds],
    )
    expect(items.map((row) => row.kind)).toContain('cross_statement_duplicate')
  })

  it('opens NONE once the same hours are moved by an applied internal_transfer', async () => {
    const batch = await seedImportBatchFixture()
    const { personId, firstDepartmentId, secondDepartmentId } = await seedTwoContractsOneDay([
      batch.id,
      batch.id,
    ])
    // Both departments' Mays have run: the same record-hours sit on two payable lines.
    await runDepartment(firstDepartmentId)
    await runDepartment(secondDepartmentId)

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

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds, 'a move is not a duplicate').toEqual([])
  })

  it('raises NOTHING for a legitimate cross-contract SPLIT SHIFT (two files, one person-day)', async () => {
    // The control the study's WS-F list asks for. Same person, same day, same two contracts,
    // same 8 h on each — and NOT a duplicate, because the two segments come from two different
    // imports. This is the case that would fail if the detector compared durations: a split
    // shift and a re-imported file look identical in hours and differ only in provenance.
    const [firstBatch, secondBatch] = await Promise.all([seedImportBatchFixture(), seedImportBatchFixture()])
    await seedTwoContractsOneDay([firstBatch.id, secondBatch.id])

    const { queueItemIds } = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(queueItemIds, 'two shifts on one day is an ordinary split shift').toEqual([])
  })
})
