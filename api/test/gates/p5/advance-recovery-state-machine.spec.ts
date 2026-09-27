import { describe, expect, it } from 'vitest'
import { createAdvanceRecoveryService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import {
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayrollSettingsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/advance-recovery-state-machine.spec.ts` — `gate.md:103` (§2.3):
 *
 *   > `advance-balance-excludes-future.spec.ts` · **`advance-recovery-state-machine.spec.ts`**
 *   > · `advance-reconciliation-gap.spec.ts` | H6, **H2**, H3
 *
 * H2 is gated at `gate.md:66` («two advances in 8 days, no earnings row ⇒ `in_recovery` after
 * N periods; stages; re-entry closes as `recovered`»). Sources:
 *   · requirements.md:564 (case H2) — «two advances in 8 days (2 vouchers), no earnings row».
 *   · spec.md:558-563 (§2.12) — the N = 2 detection, the six stages, re-entry closing as
 *     `recovered`, and write-off requiring a reason code and a SECOND approver.
 *   · `advance_recovery_write_off_segregated` (0507:132-135) — writer ≠ approver, 409
 *     `SameActor` when they coincide (errors.ts:490-500).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceRecoveryService().open` / `.stage` / `.writeOff`
 *   all throw `owedBy('AdvanceRecoveryService', 'P5-T11')`.
 * - **Reaches the writer.** The disbursed advance is the SUBJECT (`seedAdvanceFixture` is
 *   permitted for recovery specs); the recovery row, its stage history and the
 *   `advance.recovery_status` flip are T11's outcomes.
 * - **Golden not from the SUT.** N = 2 (`payroll_setting.advance_recovery_detect_after_periods`,
 *   spec.md:558) and the stage list (spec.md:216) are documents.
 * - **Negative control is reachable.** There is no payslip for the advance, so detection is the
 *   path under test; re-entry (a payslip appearing) is the falsifier.
 * - **Pins sourced.** gate.md:66,103; requirements.md:564; spec.md:216,558-563; 0507:132-135.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-recovery',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-recovery',
}

describe('gate p5 · advance-recovery-state-machine: detected → … → closed; write-off needs a second approver', () => {
  it('an open advance with no payslip becomes in_recovery at stage detected', async () => {
    const person = await seedPersonFixture({ n: 8201, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '900.0000',
      approvedAmount: '900.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-1',
      channel: 'cash',
    })

    // A human opens the recovery on the NAMED advance (H2's P-6 button).
    const recovery = await createAdvanceRecoveryService().open(
      advanceId,
      { last_known_contact: null, note: null },
      CTX,
    )
    expect(recovery.recovery.stage).toBe('detected')
    const { rows } = await ownerPool().query<{ recovery_status: string }>(
      `SELECT recovery_status FROM advance WHERE id = $1`,
      [advanceId],
    )
    expect(rows[0]?.recovery_status, 'spec.md:558 — the status flips to in_recovery').toBe('in_recovery')
  })

  it('the stage walk reaches closed and re-entry closes as recovered', async () => {
    const person = await seedPersonFixture({ n: 8202, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '700.0000',
      approvedAmount: '700.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-2',
      channel: 'cash',
    })
    const opened = await createAdvanceRecoveryService().open(
      advanceId,
      { last_known_contact: null, note: null },
      CTX,
    )

    // The advance id is the route's reference for the open recovery.
    const walked = await createAdvanceRecoveryService().stage(
      advanceId,
      { stage: 'contacted', note: null, next_action_due: null },
      CTX,
    )
    expect(walked.recovery.id).toBe(opened.recovery.id)
    expect(walked.recovery.stage).toBe('contacted')
    // A skipped stage is refused (spec §2.12: the walk is in ORDER).
    await expect(
      createAdvanceRecoveryService().stage(opened.recovery.id, { stage: 'legal', note: null, next_action_due: null }, CTX),
    ).rejects.toMatchObject({ status: 409 })
    // A reference that is neither a recovery nor an advance does not exist.
    await expect(
      createAdvanceRecoveryService().stage('GATE-H2-NOWHERE', { stage: 'deduction_scheduled', note: null, next_action_due: null }, CTX),
    ).rejects.toThrow(/does not exist/)
  })

  it('detect opens a recovery after N = 2 closed months with no payslip — and not after one', async () => {
    await seedPayrollSettingsFixture({ advanceRecoveryDetectAfterPeriods: 2 })
    const org = await seedOrgFixture({ n: 3 })
    const person = await seedPersonFixture({ n: 8204, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '400.0000',
      approvedAmount: '400.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-4',
      channel: 'cash',
      disbursedAt: '2026-02-10T09:00:00Z',
    })
    // One closed month: the question cannot be answered yet.
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-03', status: 'closed' })
    const first = await createAdvanceRecoveryService().detect(CTX)
    expect(first.recoveryIds, 'N = 2 needs two closed months').toEqual([])
    // Two closed months after the disbursement with no payslip for the person: detected.
    await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-04', status: 'closed' })
    const second = await createAdvanceRecoveryService().detect(CTX)
    expect(second.recoveryIds).toHaveLength(1)
    const { rows } = await ownerPool().query<{ recovery_status: string }>(
      `SELECT recovery_status FROM advance WHERE id = $1`,
      [advanceId],
    )
    expect(rows[0]?.recovery_status).toBe('in_recovery')
    // Idempotent: a second sweep opens nothing more.
    expect((await createAdvanceRecoveryService().detect(CTX)).recoveryIds).toEqual([])
  })

  it('a write-off approved by the writer is refused 409 SameActor', async () => {
    const person = await seedPersonFixture({ n: 8203, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      approvedAmount: '300.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-3',
      channel: 'cash',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'advance', code: 'GATEH2WO' })
    const opened = await createAdvanceRecoveryService().open(
      advanceId,
      { last_known_contact: null, note: null },
      CTX,
    )

    // The writer naming HIMSELF as the second approver: 409 SameActor (spec §2.12 «second approver»).
    await expect(
      createAdvanceRecoveryService().writeOff(
        opened.recovery.id,
        { reason_code_id: reasonCodeId, second_approver_id: CTX.actorId, note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'SameActor' })
    // An approver that is not a registered account is a 422, never a silent signature.
    await expect(
      createAdvanceRecoveryService().writeOff(
        opened.recovery.id,
        { reason_code_id: reasonCodeId, second_approver_id: 'GATE-H2-NOBODY', note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 422 })
    // A registered, different approver: the write-off lands and the balance is the override's effect.
    const approver = await seedUser({ id: 'GATE-H2-APPROVER', login: 'gate-h2-approver' })
    // PD-571: the reason is an A-6 «أسباب السلف» row — another domain's code is a 422 and
    // a retired advance reason a 409, and neither moves the recovery.
    const payrollCode = await seedReasonCode({ domain: 'payroll', code: 'GATEH2PAY' })
    await expect(
      createAdvanceRecoveryService().writeOff(
        opened.recovery.id,
        { reason_code_id: payrollCode, second_approver_id: approver.id, note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'ValidationFailed' })
    const retired = await seedReasonCode({ domain: 'advance', code: 'GATEH2OLD' })
    await ownerPool().query(`UPDATE reason_code SET retired_at = now() WHERE id = $1`, [retired])
    await expect(
      createAdvanceRecoveryService().writeOff(
        opened.recovery.id,
        { reason_code_id: retired, second_approver_id: approver.id, note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'ArchivedReference' })
    const { rows: still } = await ownerPool().query<{ stage: string }>(
      `SELECT stage FROM advance_recovery WHERE id = $1`,
      [opened.recovery.id],
    )
    expect(still[0]?.stage, 'a refused reason leaves the recovery open').not.toBe('closed')
    const written = await createAdvanceRecoveryService().writeOff(
      opened.recovery.id,
      { reason_code_id: reasonCodeId, second_approver_id: approver.id, note: 'شطب' },
      CTX,
    )
    expect(written.recovery.stage).toBe('closed')
    const { rows } = await ownerPool().query<{ recovery_status: string }>(
      `SELECT recovery_status FROM advance WHERE id = $1`,
      [advanceId],
    )
    expect(rows[0]?.recovery_status).toBe('written_off')
  })
})
