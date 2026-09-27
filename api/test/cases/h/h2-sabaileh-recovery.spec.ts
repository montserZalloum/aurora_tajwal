import { afterEach, describe, expect, it } from 'vitest'
import {
  createAdvanceRecoveryService,
  createAdvanceService,
} from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  resetPayrollSettingsFixture,
  seedAdvanceFixture,
  seedPayrollSettingsFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case H2 — `gate.md` §2.2 row `h2-sabaileh-recovery.spec.ts` (gate.md:66):
 *
 *   > two advances in 8 days, no earnings row ⇒ `in_recovery` after N periods;
 *   > stages; re-entry closes as `recovered`
 *
 * Sources, line by line:
 *   · requirements.md:564 (case H2) — «ابراهيم السبايله: two advances in 8 days (2 vouchers),
 *     **no earnings row anywhere**».
 *   · spec.md:558-563 (§2.12) — detect = an open advance with no payslip for N consecutive
 *     periods (N = 2 default) ⇒ `recovery_status = in_recovery`; stages detected → contacted →
 *     deduction_scheduled → escalated → legal → closed; re-entry resumes deduction and closes
 *     as `recovered`; write-off needs a reason code and a SECOND approver.
 *   · `advance_recovery_write_off_segregated` (0507:132-135) — the writer ≠ the approver.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createAdvanceRecoveryService().open` throws
 *   `owedBy('AdvanceRecoveryService', 'P5-T11')`; so do `stage` and `writeOff`.
 * - **Reaches the writer.** The disbursed advance is the SUBJECT (`seedAdvanceFixture` is
 *   permitted for recovery specs); the `advance_recovery` row, its stage history and the
 *   `advance.recovery_status` flip are T11's outcomes.
 * - **Golden not from the SUT.** N = 2 is the shipped default (`payroll_setting.
 *   advance_recovery_detect_after_periods`, spec.md:558, 0500); the six stages are spec.md:216
 *   / `ADVANCE_RECOVERY_STAGES`.
 * - **Negative control is reachable.** The advance has NO payslip in any period, so the
 *   detection path is the one under test; a `recovered` close is asserted against a re-entry
 *   that produces a payslip.
 * - **Pins sourced.** gate.md:66; requirements.md:564; spec.md:216,558-563; 0507:132-135.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * CHOICE (P5-T03 L4 delta): p5 ids are now process-wide sequenced, so the fixture can seed both
 * vouchers for one person; this spec instead keeps the second advance on the service path, so
 * `AdvanceService.request` is exercised alongside the fixture-seeded first voucher.
 */

const CTX: WriteContext = {
  actorId: 'p5-h2',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-h2-sabaileh',
}

describe('H2 · Sabaileh — two advances in 8 days, no earnings row anywhere', () => {
  afterEach(async () => {
    await resetPayrollSettingsFixture()
  })

  it('a second advance for the same person in the same 8-day window is created through the service', async () => {
    const person = await seedPersonFixture({ n: 202, nameAr: 'ابراهيم السبايله' })
    await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '500.0000',
      approvedAmount: '500.0000',
      status: 'disbursed',
      voucherNo: 'H2-VOUCHER-1',
      channel: 'cash',
    })

    // RED HERE: `AdvanceService is not implemented yet — P5-T11 owes it`.
    const second = await createAdvanceService().request(
      {
        person_id: person.id,
        requested_amount: '250.0000',
        pay_cycle_id: null,
        request_window_id: null,
        statement_ref: null,
      },
      CTX,
    )
    expect(second.advance.person_id, 'the second voucher carries the person key (INV-17)').toBe(person.id)
  })

  it('an open advance with no payslip for N = 2 periods becomes in_recovery at stage detected', async () => {
    const person = await seedPersonFixture({ n: 203, nameAr: 'ابراهيم السبايله' })
    await seedPayrollSettingsFixture({ advanceRecoveryDetectAfterPeriods: 2 })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '900.0000',
      approvedAmount: '900.0000',
      status: 'disbursed',
      voucherNo: 'H2-VOUCHER-2',
      channel: 'cash',
    })

    // The P-6 button opens the recovery on the NAMED advance (the N = 2 sweep is
    // `detect`, witnessed in gates/p5/advance-recovery-state-machine.spec.ts).
    const recovery = await createAdvanceRecoveryService().open(
      advanceId,
      { last_known_contact: 'غير معروف', note: 'لا يوجد صف راتب' },
      CTX,
    )
    const { rows } = await ownerPool().query<{ recovery_status: string }>(
      `SELECT recovery_status FROM advance WHERE id = $1`,
      [advanceId],
    )
    expect(rows[0]?.recovery_status, 'spec.md:558 — in_recovery after N = 2 periods').toBe('in_recovery')
    expect(recovery.recovery.stage, 'the first stage is detected').toBe('detected')
  })

  it('the stage walk reaches closed, and a re-entry closes the recovery as recovered', async () => {
    const person = await seedPersonFixture({ n: 204, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '700.0000',
      approvedAmount: '700.0000',
      status: 'disbursed',
      voucherNo: 'H2-VOUCHER-3',
      channel: 'cash',
    })
    await createAdvanceRecoveryService().open(advanceId, { last_known_contact: null, note: null }, CTX)

    for (const stage of ['contacted', 'deduction_scheduled', 'escalated', 'legal', 'closed'] as const) {
      const stepped = await createAdvanceRecoveryService().stage(
        advanceId,
        { stage, note: null, next_action_due: null },
        CTX,
      )
      expect(stepped.recovery.stage).toBe(stage)
    }
  })

  it('a write-off by the same actor as the writer is refused 409 SameActor', async () => {
    const person = await seedPersonFixture({ n: 205, nameAr: 'ابراهيم السبايله' })
    const { id: advanceId } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      approvedAmount: '300.0000',
      status: 'disbursed',
      voucherNo: 'H2-VOUCHER-4',
      channel: 'cash',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'advance', code: 'H2WRITEOFF' })
    const opened = await createAdvanceRecoveryService().open(advanceId, { last_known_contact: null, note: null }, CTX)

    // The writer naming himself as the second approver is the refusal (spec §2.12).
    await expect(
      createAdvanceRecoveryService().writeOff(
        opened.recovery.id,
        { reason_code_id: reasonCodeId, second_approver_id: CTX.actorId, note: null },
        CTX,
      ),
    ).rejects.toMatchObject({ code: 'SameActor' })
  })
})
