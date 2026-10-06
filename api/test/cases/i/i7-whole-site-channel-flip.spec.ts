import { describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedDisbursementFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_JULY,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

/**
 * Case I7 — `gate.md` §2.2 row `i7-whole-site-channel-flip.spec.ts` (gate.md:81):
 *
 *   > effective-dated channel change per person; May cash → July bank
 *
 * Sources, line by line:
 *   · requirements.md:581 (case I7) — «Whole-site channel flip May (all cash) → July (all
 *     bank) at Cementra Other».
 *   · spec.md:592 (§2.16) — «I7 (whole-site channel flip) is a data change on `person` channel
 *     coordinates, effective-dated.»
 *   · `person_disbursement_profile` (0104_person_adjacent.sql:27-47) — DATED, with the
 *     `person_disbursement_profile_no_overlap` EXCLUDE; a channel change is a successor, never
 *     an edit.
 *   · `platform/time.ts` / CONVENTIONS §3 — the business date is Asia/Amman; the profile is read
 *     as of the period.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createSettlementService().settle` throws
 *   `owedBy('SettlementService', 'P5-T13')`.
 * - **Reaches the writer.** Effective-dated profiles and approved payroll days are the inputs;
 *   frozen payment-version runs, settlements and payment instructions are the outcomes.
 * - **Golden not from the SUT.** «May cash → July bank» is requirements.md:581 / spec.md:592.
 * - **Negative control is reachable.** The two profiles are effective-dated and non-overlapping;
 *   a reader that ignores the date would read one channel for both months.
 * - **Pins sourced.** gate.md:81; requirements.md:581; spec.md:592; 0104:27-47; PD-375.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * PD-375 (ruling): the instruction's channel and coordinates come from
 * `person_disbursement_profile` as of the settlement's period END and are copied by T13 at
 * `PaymentInstructionService.create()` (which `settle()` calls).
 */

const CTX: WriteContext = {
  actorId: 'p5-i7',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-i7-channel-flip',
}

describe('I7 · whole-site channel flip — May cash → July bank, read as of the period', () => {
  it('the instruction for each month carries the profile effective on that month', async () => {
    await seedPayrollRuleLayer()
    const person = await seedPersonFixture({ n: 9701, nameAr: 'عامل تحويل القناة' })
    await seedDisbursementFixture({
      n: 1,
      personId: person.id,
      channel: 'cash',
      validFrom: '2026-05-01',
      validTo: '2026-06-30',
    })
    await seedDisbursementFixture({
      n: 2,
      personId: person.id,
      channel: 'bank',
      validFrom: '2026-07-01',
      validTo: null,
    })
    const mayMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      nameAr: person.nameAr,
      personId: person.id,
      ssEnrolled: false,
      approvalState: 'unsigned',
    })
    const julyMonth = await seedPayrollMonthFixture({
      period: P5_PERIOD_JULY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      contractId: mayMonth.contract.id,
      personId: person.id,
      org: mayMonth.org,
      ssEnrolled: false,
      approvalState: 'unsigned',
    })
    await completeDepartmentDaysFixture({ departmentId: mayMonth.department.id, yearMonth: P5_PERIOD_MAY })
    await completeDepartmentDaysFixture({ departmentId: julyMonth.department.id, yearMonth: P5_PERIOD_JULY })

    const mayPeriod = await seedAccountingPeriodFixture({ departmentId: mayMonth.department.id, yearMonth: P5_PERIOD_MAY })
    const mayRun = await createPayrollRunService().start(
      { accounting_period_id: mayPeriod.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollRunService().freeze(mayRun.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    const maySettlement = await createSettlementService().assemble(
      { period: P5_PERIOD_MAY, person_id: person.id },
      CTX,
    )

    const settled = await createSettlementService().settle(maySettlement.settlement.id, CTX)
    const { rows: mayInstruction } = await ownerPool().query<{ channel: string }>(
      `SELECT channel FROM payment_instruction WHERE id = $1`,
      [settled.payment_instruction_id],
    )
    expect(mayInstruction[0]?.channel, 'May reads the cash profile (requirements.md:581)').toBe('cash')

    const julyPeriod = await seedAccountingPeriodFixture({ departmentId: julyMonth.department.id, yearMonth: P5_PERIOD_JULY })
    const julyRun = await createPayrollRunService().start(
      { accounting_period_id: julyPeriod.id, version_kind: 'payment' },
      CTX,
    )
    await createPayrollRunService().freeze(julyRun.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    const julySettlement = await createSettlementService().assemble(
      { period: P5_PERIOD_JULY, person_id: person.id },
      CTX,
    )
    const settledJuly = await createSettlementService().settle(julySettlement.settlement.id, CTX)
    const { rows: july } = await ownerPool().query<{ channel: string }>(
      `SELECT channel FROM payment_instruction WHERE id = $1`,
      [settledJuly.payment_instruction_id],
    )
    expect(july[0]?.channel, 'July reads the successor bank profile').toBe('bank')
  })
})
