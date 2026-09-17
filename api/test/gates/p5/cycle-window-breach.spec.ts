import { describe, expect, it } from 'vitest'
import { createCycleWindowBreachDetector } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md` §2.3 row (`gate.md:108`), `cycle-window-breach.spec.ts`:
 *
 *   > `FR-PAY-16`
 *
 * `spec.md:581` (§2.14): «Attendance outside the declared window → `cycle_window_breach`
 * queue item». `requirements.md:235` (FR-PAY-16): «Attendance recorded outside the declared
 * window raises an alert instead of being absorbed silently». `spec.md:19-20` (§1.1) fixes the
 * column test: `entry_date` outside `[period_start, period_end]` for a participant. The kind
 * is registered in `0500:87` and its subject is
 * `{pay_cycle_id, attendance_record_id}` (`queue.ts:169,219`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createCycleWindowBreachDetector()` throws
 *   `owedBy('CycleWindowBreachDetector', 'P5-T17')` — the detector is T17's. Labelled
 *   `RED HERE`.
 * - **Reaches the writer.** The `review_queue_item` is the detector's output; the fixture
 *   seeds the cycle, its participant and the two attendance records (SUBJECT).
 * - **Golden not from the SUT.** The window `[2026-04-13, 2026-05-17]` is case J1's own;
 *   the subject keys are `queue.ts:169`. No fixture writes a queue item.
 * - **Negative control is reachable.** Record B is INSIDE the window and Record A is OUTSIDE,
 *   for the same participant — so a detector that flagged nothing, or flagged everything,
 *   fails one of the two assertions.
 * - **Pins sourced.** `spec.md:19-20,581`; `requirements.md:235`; `0500:87`; `queue.ts:169`.
 * - **Tenancy probe: N/A.** In-process detector, no route.
 *
 * PD-147: the world is built inside ONE `it()`.
 */

const CTX: WriteContext = {
  actorId: 'p5-cycle-window',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-cycle-window',
}

describe('p5 gate · an attendance record outside a free-date cycle’s window raises cycle_window_breach', () => {
  it('the outside record raises one item keyed on its id; the inside record raises none (RED: CycleWindowBreachDetector is T17)', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: '40.0000',
      classify: false,
      workedDays: [],
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [
        { contractId: month.contract.id, personId: month.person.id, routing: 'direct' },
      ],
    })

    // A: OUTSIDE the window (20 May). B: INSIDE it (10 May) — the negative control.
    const outside = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id,
      departmentId: month.department.id,
      entryDate: '2026-05-20',
      payableSeconds: 8 * 3600,
    })
    const inside = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id,
      departmentId: month.department.id,
      entryDate: '2026-05-10',
      payableSeconds: 8 * 3600,
    })

    // RED HERE: `createCycleWindowBreachDetector()` throws
    // `owedBy('CycleWindowBreachDetector', 'P5-T17')`.
    const detector = createCycleWindowBreachDetector()
    const { queueItemIds } = await detector.detect({ payCycleId: cycle.id }, CTX)
    expect(queueItemIds).toHaveLength(1)

    const { rows } = await ownerPool().query<{ subject_ref: { attendance_record_id: string } }>(
      `SELECT subject_ref FROM review_queue_item
        WHERE kind = 'cycle_window_breach' AND subject_ref->>'pay_cycle_id' = $1`,
      [cycle.id],
    )
    expect(rows, 'exactly the outside record').toHaveLength(1)
    expect(rows[0]?.subject_ref.attendance_record_id, 'keyed on the record id').toBe(outside.id)
    expect(
      rows.some((row) => row.subject_ref.attendance_record_id === inside.id),
      'the inside record raises none',
    ).toBe(false)
  })
})
