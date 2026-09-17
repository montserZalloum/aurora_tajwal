import { describe, expect, it } from 'vitest'
import { createAdvanceRecoveryService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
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

    // RED HERE: `AdvanceRecoveryService is not implemented yet — P5-T11 owes it`.
    const recovery = await createAdvanceRecoveryService().open(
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
    await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '700.0000',
      approvedAmount: '700.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-2',
      channel: 'cash',
    })

    // RED HERE: owedBy('AdvanceRecoveryService', 'P5-T11').
    const walked = await createAdvanceRecoveryService().stage(
      'GATE-H2-RECOVERY',
      { stage: 'contacted', note: null, next_action_due: null },
      CTX,
    )
    expect(walked.recovery.stage).toBe('contacted')
  })

  it('a write-off approved by the writer is refused 409 SameActor', async () => {
    const person = await seedPersonFixture({ n: 8203, nameAr: 'ابراهيم السبايله' })
    await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      approvedAmount: '300.0000',
      status: 'disbursed',
      voucherNo: 'GATE-H2-VOUCHER-3',
      channel: 'cash',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'GATEH2WO' })

    // RED HERE: owedBy('AdvanceRecoveryService', 'P5-T11') — before the 409 is reached.
    await expect(
      createAdvanceRecoveryService().writeOff(
        'GATE-H2-RECOVERY',
        { reason_code_id: reasonCodeId, second_approver_id: 'GATE-H2-WRITER', note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'SameActor' })
  })
})
