import { describe, expect, it } from 'vitest'
import { createInternalTransferService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedInternalTransferFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case I2 — `gate.md` §2.2 row `i2-ala-ratibihi-routing.spec.ts` (gate.md:76):
 *
 *   > «على راتبه» = `routing` + transfer; gross stays visible at the source with zero payable;
 *   > خالد عيد / محمود اسحاق money surfaces in the Maint settlement once
 *
 * Sources, line by line:
 *   · requirements.md:576 (case I2) — ««على راتبه» implemented by blanking the rate: hours
 *     kept, gross 0, money surfaces in Maint payroll».
 *   · spec.md:25-31 (§1.1 PLAN, BR-18) — ««على راتبه» is a ROUTING ATTRIBUTE on the person's
 *     cycle-participation record. With `routing = على_راتبه` the cycle's slip for this person is
 *     produced, then MOVED into the person's monthly settlement through an internal_transfer
 *     (§2.14) — never by blanking a rate.»
 *   · spec.md:585 (§2.15) — «the cycle slip's net moves to the person's monthly settlement
 *     (`transferred_على_راتبه` status on the cycle instruction; I2's rate-blanking is not
 *     representable)».
 *   · `PARTICIPATION_ROUTINGS = ['direct', 'على_راتبه']` (`enums.ts:139`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createInternalTransferService().create` throws
 *   `owedBy('InternalTransferService', 'P5-T14')`.
 * - **Reaches the writer.** The cycle, the participation with `routing = على_راتبه` and the two
 *   slips are the SUBJECT; the `transfer_out`/`transfer_in` lines, the zero payable and the
 *   `transferred_على_راتبه` status are T14's outcomes.
 * - **Golden not from the SUT.** «routing + transfer, never blanking a rate» is spec.md:25-31.
 * - **Negative control is reachable.** The cycle slip and the monthly slip BOTH exist, so a copy
 *   (money on both) is reachable and the move must zero the source.
 * - **Pins sourced.** gate.md:76; requirements.md:576; spec.md:25-31,585; enums.ts:139.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-i2',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i2-ala-ratibihi',
}

describe('I2 · على راتبه — a routing attribute executed by a transfer, never a blanked rate', () => {
  it('the cycle slip is moved into the monthly settlement: source zero and visible, target typed', async () => {
    await seedPayrollRuleLayer()
    const cyclePerson = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'مقطوع',
      payRateKind: 'daily',
      payRate: '20.0000',
      classify: false,
    })
    const monthly = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '500.0000',
      personId: cyclePerson.person.id,
      org: await seedOrgFixture({ n: 2 }),
      primary: true,
      classify: false,
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-13',
      periodEnd: '2026-05-17',
      endMode: 'planned_editable',
      status: 'open',
      declaredStandardDayHours: 12,
      participants: [
        {
          contractId: cyclePerson.contract.id,
          personId: cyclePerson.person.id,
          routing: 'على_راتبه',
          personalDailyRate: '20.0000',
        },
      ],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: cyclePerson.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      payCycleId: cycle.id,
    })
    const sourceSlip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: cyclePerson.person.id,
      contractId: cyclePerson.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '240.0000',
      deductions: '0.0000',
      net: '240.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 12 * HOUR, exactAmount: '240.0000' }],
    })
    const targetSlip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: monthly.person.id,
      contractId: monthly.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '500.0000',
      deductions: '0.0000',
      net: '500.0000',
      isPrimary: true,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '500.0000' }],
    })
    const transfer = await seedInternalTransferFixture({
      personId: cyclePerson.person.id,
      kind: 'على_راتبه_cycle_to_monthly',
      fromRef: { payslip_id: sourceSlip.id },
      toRef: { payslip_id: targetSlip.id },
      amount: '240.0000',
      reason: 'على راتبه — نقل ناتج الدورة إلى تسوية الشهر',
    })

    // RED HERE: `InternalTransferService is not implemented yet — P5-T14 owes it`.
    const applied = await createInternalTransferService().apply(transfer.id, CTX)
    expect(applied.transfer.kind).toBe('على_راتبه_cycle_to_monthly')

    const { rows: sourceLines } = await ownerPool().query<{ payable: boolean; source_status: string | null }>(
      `SELECT payable, source_status FROM payslip_line WHERE payslip_id = $1 AND transfer_id = $2`,
      [sourceSlip.id, transfer.id],
    )
    expect(sourceLines[0]?.payable, 'the cycle slip keeps its hours but pays zero (spec.md:585)').toBe(false)
    expect(sourceLines[0]?.source_status).toBe('transferred')
    const { rows: gross } = await ownerPool().query<{ gross: string }>(
      `SELECT gross FROM payslip WHERE id = $1`,
      [sourceSlip.id],
    )
    expect(gross[0]?.gross, 'the gross stays VISIBLE at the source').toBe('240.0000')
  })
})
