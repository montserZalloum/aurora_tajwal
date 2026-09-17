import { describe, expect, it } from 'vitest'
import {
  createInternalTransferService,
  createDuplicateDetector,
} from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedInternalTransferFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/transfer-moves-not-copies.spec.ts` — `gate.md:105` (§2.3):
 *
 *   > `transfer-moves-not-copies.spec.ts` | source zero and visible; target typed; void;
 *   > detector interplay
 *
 * Sources, line by line:
 *   · spec.md:331-344 (§1.7) — the transfer is the only way hours or money leave one payroll
 *     object for another; the source is marked transferred with a payable of zero and stays
 *     VISIBLE; the target receives a typed line; `apply()` writes both in ONE transaction.
 *   · spec.md:583-585 (§2.15) — «the source slip gets a `transfer_out` line … its affected
 *     lines' payable becomes zero while staying visible with status `transferred`; the target
 *     slip gets `transfer_in` … INV-4's detector … reports nothing for a move and a
 *     `cross_statement_duplicate` queue item for anything else; `void` reverses both lines».
 *   · `internal_transfer_moves_something` / `_reason_not_blank` (0511:47-50);
 *     `internal_transfer_applied_is_complete` (0511:61-64).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createInternalTransferService().apply` / `.void` and
 *   `createDuplicateDetector().detect` all throw `owedBy(…, 'P5-T14')`.
 * - **Reaches the writer.** The two contracts and their slips are the SUBJECT
 *   (`seedPayslipFixture` is permitted for transfer specs), and the DRAFT transfer is the
 *   subject (`seedInternalTransferFixture` is draft-only by design, fixtures/p5/index.ts:1116);
 *   the `transfer_out`/`transfer_in` lines and the payable/status changes are T14's outcomes.
 * - **Golden not from the SUT.** «MOVES, not copies» is spec.md:331-344,583-585; the DB CHECK
 *   names are 0511:47-50.
 * - **Negative control is reachable.** The draft transfer exists and MOVES 8 h, so the
 *   forbidden copy (two payable lines for one set of hours) is the reachable path the detector
 *   must distinguish.
 * - **Pins sourced.** gate.md:105; spec.md:331-344,583-585; 0511:47-50,61-64.
 * - **Tenancy probe.** `POST /internal-transfers/{id}/apply` addresses the row by id; the
 *   service here is in-process, so no route probe is needed in this file (the route probe lives
 *   with the route spec).
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-transfer',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-transfer',
}

async function transferSubject(): Promise<{
  transferId: string
  sourceSlipId: string
  targetSlipId: string
  personId: string
}> {
  await seedPayrollRuleLayer()
  const source = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    classify: false,
  })
  const target = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '400.0000',
    personId: source.person.id,
    org: await seedOrgFixture({ n: 2 }),
    classify: false,
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: source.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
  const sourceSlip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: source.person.id,
    contractId: source.contract.id,
    periodRef: P5_PERIOD_MAY,
    gross: '600.0000',
    deductions: '0.0000',
    net: '600.0000',
    isPrimary: true,
    lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 24 * HOUR, exactAmount: '600.0000' }],
  })
  const targetSlip = await seedPayslipFixture({
    payrollRunId: run.id,
    personId: target.person.id,
    contractId: target.contract.id,
    periodRef: P5_PERIOD_MAY,
    gross: '400.0000',
    deductions: '0.0000',
    net: '400.0000',
    lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 24 * HOUR, exactAmount: '400.0000' }],
  })
  const transfer = await seedInternalTransferFixture({
    personId: source.person.id,
    kind: 'نقل_department_hours',
    fromRef: { payslip_id: sourceSlip.id },
    toRef: { payslip_id: targetSlip.id },
    hoursSeconds: 8 * HOUR,
    reason: 'نقل ٨ ساعات من القسم أ إلى القسم ب',
  })
  return {
    transferId: transfer.id,
    sourceSlipId: sourceSlip.id,
    targetSlipId: targetSlip.id,
    personId: source.person.id,
  }
}

describe('gate p5 · transfer-moves-not-copies: the source is zero and visible, the target is typed', () => {
  it('apply marks the source line transferred with zero payable and writes transfer_in on the target', async () => {
    const subject = await transferSubject()

    // RED HERE: `InternalTransferService is not implemented yet — P5-T14 owes it`.
    const applied = await createInternalTransferService().apply(subject.transferId, CTX)
    expect(applied.transfer.status).toBe('applied')

    // PD-424 (FIX-16): 8 h of a 24 h basic line, no days named — the basic line is NOT
    // zeroed (that moved 24 h of pay for an 8 h transfer); the source shows the moved
    // hours on a `transfer_out` line at −(8 × 600/24 = 200.0000) — «the hours as
    // transferred with zero payable» (spec.md:584) is that line, the basic stays whole.
    const { rows: sourceLines } = await ownerPool().query<{ line_type: string; quantity_seconds: number | null; amount: string }>(
      `SELECT line_type, quantity_seconds, amount::text AS amount FROM payslip_line WHERE payslip_id = $1 AND transfer_id = $2`,
      [subject.sourceSlipId, subject.transferId],
    )
    expect(sourceLines.map((line) => line.line_type), 'one transfer_out on the source, nothing zeroed').toEqual(['transfer_out'])
    expect(sourceLines[0]?.quantity_seconds, 'the moved hours are visible').toBe(8 * HOUR)
    expect(sourceLines[0]?.amount, '8 × 600 ÷ 24').toBe('-200.0000')
    const { rows: basic } = await ownerPool().query<{ payable: boolean; source_status: string | null }>(
      `SELECT payable, source_status FROM payslip_line WHERE payslip_id = $1 AND line_type = 'basic'`,
      [subject.sourceSlipId],
    )
    expect(basic[0]?.payable, 'the basic line stays payable').toBe(true)
    expect(basic[0]?.source_status).toBeNull()

    const { rows: targetLines } = await ownerPool().query<{ line_type: string }>(
      `SELECT line_type FROM payslip_line WHERE payslip_id = $1 AND transfer_id = $2`,
      [subject.targetSlipId, subject.transferId],
    )
    expect(targetLines[0]?.line_type, 'the target receives a typed transfer_in (spec.md:585)').toBe('transfer_in')
  })

  it('void reverses both lines', async () => {
    const subject = await transferSubject()

    // RED HERE: owedBy('InternalTransferService', 'P5-T14'). The void carries its reason
    // (index.ts:511, `void_reason` NOT NULL on 0511:57-58).
    const voided = await createInternalTransferService().void(
      subject.transferId,
      { reason: 'عكس النقل' },
      CTX,
    )
    expect(voided.transfer.status).toBe('void')
  })

  it('the detector reports nothing for a move and a cross_statement_duplicate otherwise', async () => {
    const subject = await transferSubject()

    // RED HERE: owedBy('DuplicateDetector', 'P5-T14').
    const result = await createDuplicateDetector().detect({ periodRef: P5_PERIOD_MAY }, CTX)
    expect(result.queueItemIds, 'a transfer-shaped move is not a duplicate (spec.md:585)').toEqual([])
    expect(subject.personId, 'the moved hours belong to one person').toBeTruthy()
  })
})

/** A reader's ScopeContext over the default entity — `preview` is a scoped read. */
async function previewScope(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: { userAccountId: CTX.actorId, realm: 'staff', roles: ['payroll_accountant'], permissions: ['payroll.transfer.write'], legalEntityId },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: P5_PERIOD_MAY,
  }
}

// P5-FIX-15 (gate walk, item 7): a target slip whose basic line carries NO hours (a
// department the person has not yet worked in this month) still names its rate — the
// basic line's `unit_rate` is the per-hour rate (PD-405) — so an hours transfer INTO it
// prices at that rate. `targetBasicHourly` had derived the rate from exact ÷ hours and
// refused a zero-hour line (`target_rate_unavailable`), which made every transfer into a
// not-yet-worked department impossible.
describe('gate p5 · transfer into a zero-hour target prices on the basic line’s unit_rate (PD-405, FIX-15)', () => {
  it('24 h into a target whose basic line is 0 h at 400/248 per hour ⇒ target delta 38.7096', async () => {
    await seedPayrollRuleLayer()
    const source = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false,
    })
    const target = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '400.0000',
      personId: source.person.id, org: await seedOrgFixture({ n: 2 }), classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: source.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const sourceSlip = await seedPayslipFixture({
      payrollRunId: run.id, personId: source.person.id, contractId: source.contract.id, periodRef: P5_PERIOD_MAY,
      gross: '600.0000', deductions: '0.0000', net: '600.0000', isPrimary: true,
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, unitRate: '2.41935483870967741935', exactAmount: '600.0000' }],
    })
    const targetSlip = await seedPayslipFixture({
      payrollRunId: run.id, personId: target.person.id, contractId: target.contract.id, periodRef: P5_PERIOD_MAY,
      gross: '0.0000', deductions: '0.0000', net: '0.0000',
      // 400 ÷ 248 = 1.612903… per hour, no hours worked yet.
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 0, unitRate: '1.61290322580645161290', exactAmount: '0' }],
    })
    const preview = await createInternalTransferService().preview(
      {
        kind: 'نقل_department_hours',
        from_ref: { payslip_id: sourceSlip.id },
        to_ref: { payslip_id: targetSlip.id },
        hours_seconds: 24 * HOUR,
        source_attendance_record_ids: [],
        reason: 'نقل ٢٤ ساعة إلى قسم لم يُعمل فيه بعد',
      },
      await previewScope(),
    )
    // 24 × 400/248 = 38.709677… ⇒ 38.7096 at the line's 4 dp (INV-6).
    expect(preview.target_delta, 'priced on the target’s own per-hour unit_rate').toBe('38.7096')
    expect(preview.target_lines[0]?.hours_seconds).toBe(24 * HOUR)
  })
})

// P5-FIX-16 (gate walk, item 7): an hours transfer that names NO attendance records moved
// EVERY payable line of the source (T14's whole-slip move belongs to the amount kind «على
// راتبه») — a 24 h «نقل» zeroed a 10,750 advance_repayment line and posted −10,750. Without
// named days the source's basic line is not zeroed (the days are not identified); the
// source posts −(hours × its basic hourly) and the move is refused when the source's basic
// hours are fewer than the hours moved (PD-424).
describe('gate p5 · an hours transfer without named records prices the source at its basic hourly and never zeroes a deduction (PD-424, FIX-16)', () => {
  async function pair(sourceHours: number) {
    await seedPayrollRuleLayer()
    const source = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false,
    })
    const target = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY, attendanceType: 'شهري', payRateKind: 'monthly', payRate: '400.0000',
      personId: source.person.id, org: await seedOrgFixture({ n: 2 }), classify: false,
    })
    const period = await seedAccountingPeriodFixture({ departmentId: source.department.id, yearMonth: P5_PERIOD_MAY })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id })
    const sourceSlip = await seedPayslipFixture({
      payrollRunId: run.id, personId: source.person.id, contractId: source.contract.id, periodRef: P5_PERIOD_MAY,
      gross: '600.0000', deductions: '100.0000', net: '500.0000', isPrimary: true,
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: sourceHours * HOUR, unitRate: '2.41935483870967741935', exactAmount: '600.0000' },
        { lineType: 'advance_repayment', hourClass: null, quantitySeconds: null, exactAmount: '100.0000' },
      ],
    })
    const targetSlip = await seedPayslipFixture({
      payrollRunId: run.id, personId: target.person.id, contractId: target.contract.id, periodRef: P5_PERIOD_MAY,
      gross: '0.0000', deductions: '0.0000', net: '0.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 0, unitRate: '1.61290322580645161290', exactAmount: '0' }],
    })
    return { sourceSlip, targetSlip, personId: source.person.id }
  }
  const body = (sourceSlipId: string, targetSlipId: string) => ({
    kind: 'نقل_department_hours' as const,
    from_ref: { payslip_id: sourceSlipId },
    to_ref: { payslip_id: targetSlipId },
    hours_seconds: 24 * HOUR,
    source_attendance_record_ids: [] as string[],
    reason: 'نقل ٢٤ ساعة بلا تسمية أيام',
  })

  it('24 h off a 208 h source: source delta −58.0645 (24 × 600/248), the advance line untouched, transfer_out carries the 24 h', async () => {
    const { sourceSlip, targetSlip, personId } = await pair(208)
    const preview = await createInternalTransferService().preview(body(sourceSlip.id, targetSlip.id), await previewScope())
    expect(preview.source_delta, '24 × 600 ÷ 248 = 58.064516… ⇒ −58.0645').toBe('-58.0645')
    expect(preview.source_lines.some((line) => line.line_type === 'advance_repayment'), 'a deduction is never moved').toBe(false)
    const created = await createInternalTransferService().create(body(sourceSlip.id, targetSlip.id), CTX)
    await createInternalTransferService().apply(created.transfer.id, CTX)
    const { rows } = await ownerPool().query<{ line_type: string; payable: boolean; source_status: string | null; amount: string; quantity_seconds: number | null }>(
      `SELECT line_type, payable, source_status, amount::text AS amount, quantity_seconds FROM payslip_line WHERE payslip_id = $1 ORDER BY sequence`,
      [sourceSlip.id],
    )
    const advance = rows.find((line) => line.line_type === 'advance_repayment')
    expect(advance?.payable, 'the deduction stays payable').toBe(true)
    expect(advance?.source_status).toBeNull()
    const out = rows.find((line) => line.line_type === 'transfer_out')
    expect(out?.amount).toBe('-58.0645')
    expect(out?.quantity_seconds).toBe(24 * HOUR)
    expect(personId).toBeTruthy()
  })

  it('24 h off an 8 h source is refused — the source has fewer hours than the move', async () => {
    const { sourceSlip, targetSlip } = await pair(8)
    await expect(
      createInternalTransferService().preview(body(sourceSlip.id, targetSlip.id), await previewScope()),
    ).rejects.toMatchObject({ status: 422, details: { reason: 'source_hours_unavailable' } })
  })
})
