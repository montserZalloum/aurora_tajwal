import { createApprovedComponent } from '../../support/approved-component.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSettlementComponentService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { readSlipTotals } from '../../../src/money/payroll/slip-totals.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedContractAllowanceFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPaymentFileFixture,
  seedPaymentInstructionFixture,
  seedPayslipFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-component-rerun-carry',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-component-rerun-carry',
}

describe('p5 gate · unfrozen P-7 components carry into a replacement payment run', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('keeps the signed A-6 line and derives the new payslip totals from it', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      ssEnrolled: false,
      hoursPerDay: 8,
      restWeekdays: [5],
      approvalState: 'unsigned',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const negativeCategory = lookups.settlementCategoryIds[1]
    if (!negativeCategory) throw new Error('seedLookupsFixture returned no negative settlement category id')

    const run1 = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 1,
      status: 'completed',
    })
    const slip1 = await seedPayslipFixture({
      payrollRunId: run1.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '290.0000',
      deductions: '0.0000',
      net: '290.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '290.0000' }],
    })
    const component = await createApprovedComponent({
      payslip_id: slip1.id,
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Run replacement carry verification',
    }, CTX)

    const run2 = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)

    const { rows } = await ownerPool().query<{
      id: string
      amount: string
      exact_amount: string
      settlement_category_id: string | null
      net: string
      trace_id: string | null
    }>(
      `SELECT l.id, l.amount::text AS amount,
              l.exact_amount::numeric(30, 4)::text AS exact_amount,
              l.settlement_category_id, p.net::text AS net, l.trace_id
         FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1
          AND p.person_id = $2
          AND p.employment_contract_id = $3
          AND p.period_ref = $4
          AND l.line_type = 'settlement_component'
          AND l.settlement_category_id = $5`,
      [run2.run_id, month.person.id, month.contract.id, P5_PERIOD_MAY, negativeCategory],
    )

    expect(rows, 'the unfrozen source line must exist on the replacement run').toHaveLength(1)
    expect(rows[0], 'carry preserves the signed category and amount but writes a new line').toMatchObject({
      amount: '-102.0000',
      exact_amount: '-102.0000',
      settlement_category_id: negativeCategory,
    })
    expect(rows[0]?.id, 'the replacement has its own line identity').not.toBe(component.id)
    expect(rows[0]?.trace_id, 'the carried line retains an explanation').toBeTruthy()
    const totals = await readSlipTotals(ownerPool(), String((await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2 AND employment_contract_id = $3 AND period_ref = $4',
      [run2.run_id, month.person.id, month.contract.id, P5_PERIOD_MAY],
    )).rows[0]?.id ?? ''))
    expect(rows[0]?.net, 'the new slip stores the totals calculated from its lines').toBe(totals.net)
  })

  it('skips an interrupted version and carries the line once through successive recomputes', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      ssEnrolled: false,
      hoursPerDay: 8,
      restWeekdays: [5],
      approvalState: 'unsigned',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const negativeCategory = lookups.settlementCategoryIds[1]
    if (!negativeCategory) throw new Error('seedLookupsFixture returned no negative settlement category id')

    const run1 = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 1,
      status: 'completed',
    })
    const slip1 = await seedPayslipFixture({
      payrollRunId: run1.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '290.0000',
      deductions: '0.0000',
      net: '290.0000',
      lines: [{ lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '290.0000' }],
    })
    const component = await createApprovedComponent({
      payslip_id: slip1.id,
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Run replacement carry verification after interruption',
    }, CTX)

    // A halted run occupies v2 but did not produce a payable measurement.
    await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 2,
      status: 'halted',
    })

    const run3 = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const run4 = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)

    const { rows } = await ownerPool().query<{
      id: string
      sequence: number
      run_status: string
      net: string
      component_count: number
      component_total: string
    }>(
      `SELECT l.id, r.sequence, r.status AS run_status, p.net::text AS net,
              count(l.id)::int AS component_count,
              COALESCE(sum(l.exact_amount), 0)::numeric(30, 4)::text AS component_total
         FROM payroll_run r
         JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line l
           ON l.payslip_id = p.id
          AND l.line_type = 'settlement_component'
          AND l.settlement_category_id = $5
        WHERE r.id = ANY($1::text[])
          AND p.person_id = $2
          AND p.employment_contract_id = $3
          AND p.period_ref = $4
        GROUP BY l.id, r.sequence, r.status, p.id
        ORDER BY r.sequence, l.id`,
      [[run3.run_id, run4.run_id], month.person.id, month.contract.id, P5_PERIOD_MAY, negativeCategory],
    )

    expect(rows, 'both replacement runs retain exactly one signed deduction').toHaveLength(2)
    expect(rows.map(({ sequence, run_status, net, component_count, component_total }) => ({
      sequence,
      run_status,
      net,
      component_count,
      component_total,
    }))).toEqual([
      { sequence: 3, run_status: 'completed', net: '188.0000', component_count: 1, component_total: '-102.0000' },
      { sequence: 4, run_status: 'completed', net: '188.0000', component_count: 1, component_total: '-102.0000' },
    ])
    expect(rows.every((row) => row.id !== component.id), 'each replacement writes a fresh line id').toBe(true)
  })

  async function seedMay() {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '290.0000',
      ssEnrolled: false,
      hoursPerDay: 8,
      restWeekdays: [5],
      approvalState: 'unsigned',
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const lookups = await seedLookupsFixture({ commercialContractId: month.org.commercialContractId })
    const negativeCategory = lookups.settlementCategoryIds[1]
    if (!negativeCategory) throw new Error('seedLookupsFixture returned no negative settlement category id')
    return { month, period, negativeCategory }
  }

  async function componentsOf(runId: string, personId: string) {
    const { rows } = await ownerPool().query<{ status: string; net: string; amounts: string[] }>(
      `SELECT p.status, p.net::text AS net,
              COALESCE(array_agg(l.exact_amount::numeric(30, 4)::text ORDER BY l.sequence)
                FILTER (WHERE l.id IS NOT NULL), '{}') AS amounts
         FROM payslip p
         LEFT JOIN payslip_line l ON l.payslip_id = p.id AND l.line_type = 'settlement_component'
        WHERE p.payroll_run_id = $1 AND p.person_id = $2
        GROUP BY p.id`,
      [runId, personId],
    )
    return rows
  }

  async function slipOf(runId: string, personId: string): Promise<string> {
    const { rows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM payslip WHERE payroll_run_id = $1 AND person_id = $2',
      [runId, personId],
    )
    if (!rows[0]) throw new Error(`no payslip for ${personId} on run ${runId}`)
    return rows[0].id
  }

  it('carries a line entered on the audit version into the payment version (P-2 defaults to audit)', async () => {
    const { month, period, negativeCategory } = await seedMay()
    const audit = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'audit',
    }, CTX)
    await createApprovedComponent({
      payslip_id: await slipOf(audit.run_id, month.person.id),
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'C16 one-off deduction entered after the audit version',
    }, CTX)
    const postAudit = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'post_audit',
    }, CTX)
    const payment = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)

    expect(await componentsOf(postAudit.run_id, month.person.id)).toEqual([
      { status: 'computed', net: '188.0000', amounts: ['-102.0000'] },
    ])
    expect(await componentsOf(payment.run_id, month.person.id)).toEqual([
      { status: 'computed', net: '188.0000', amounts: ['-102.0000'] },
    ])
  })

  it('carries the edited line from a halted version whose slip was computed', async () => {
    const { month, period, negativeCategory } = await seedMay()
    const audit = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'audit',
    }, CTX)
    await createApprovedComponent({
      payslip_id: await slipOf(audit.run_id, month.person.id),
      settlement_category_id: negativeCategory,
      amount: '-400.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Deduction larger than the salary halts the next version',
    }, CTX)
    const halted = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    expect(await componentsOf(halted.run_id, month.person.id)).toEqual([
      { status: 'halted', net: '-110.0000', amounts: ['-400.0000'] },
    ])
    // The accountant corrects the line on the CURRENT (halted) version, as P-7 does.
    const { rows: [carried] } = await ownerPool().query<{ id: string }>(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'settlement_component'`,
      [halted.run_id, month.person.id],
    )
    await createSettlementComponentService().update(carried!.id, {
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Corrected to the C16 amount',
    }, CTX)
    await createSettlementComponentService().approve(carried!.id, { reason: 'اعتماد التصحيح' }, { ...CTX, actorId: 'carry-checker' })
    const rerun = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)

    expect(await componentsOf(rerun.run_id, month.person.id)).toEqual([
      { status: 'computed', net: '188.0000', amounts: ['-102.0000'] },
    ])
  })

  it('carries a component from an outdated frozen payment through successive recomputes exactly once', async () => {
    const { month, period, negativeCategory } = await seedMay()
    const source = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const sourceSlipId = await slipOf(source.run_id, month.person.id)
    await createApprovedComponent({
      payslip_id: sourceSlipId,
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Approved deduction before the frozen run is marked outdated',
    }, CTX)

    const operator = await app.asStaff()
    const frozen = await operator.agent.post(`/api/payroll/runs/${source.run_id}/freeze`)
      .set('Idempotency-Key', 'p7-outdated-frozen-source')
      .send({ reason: 'تجميد نسخة راتب مع بند فروقات معتمد' })
    expect(frozen.status, frozen.text).toBe(201)

    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'personal',
      amount: '80.0000',
      validFrom: '2026-05-01',
    })
    const { rows: marked } = await ownerPool().query<{ input_change_at: Date | string | null }>(
      'SELECT input_change_at FROM payroll_run WHERE id = $1',
      [source.run_id],
    )
    expect(marked[0]?.input_change_at, 'the allowance change marks frozen F1 outdated').not.toBeNull()

    const second = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const third = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const frozenThird = await operator.agent.post(`/api/payroll/runs/${third.run_id}/freeze`)
      .set('Idempotency-Key', 'p7-outdated-frozen-successor')
      .send({ reason: 'تجميد النسخة المصححة' })
    expect(frozenThird.status, frozenThird.text).toBe(201)

    const { rows } = await ownerPool().query<{
      sequence: number
      run_status: string
      net: string
      component_count: number
      amounts: string[]
    }>(
      `SELECT r.sequence, r.status AS run_status, p.net::text AS net,
              count(l.id)::int AS component_count,
              COALESCE(array_agg(l.exact_amount::numeric(30, 4)::text ORDER BY l.sequence)
                FILTER (WHERE l.id IS NOT NULL), '{}') AS amounts
         FROM payroll_run r
         JOIN payslip p ON p.payroll_run_id = r.id
         LEFT JOIN payslip_line l
           ON l.payslip_id = p.id AND l.line_type = 'settlement_component'
        WHERE r.id = ANY($1::text[])
          AND p.person_id = $2 AND p.employment_contract_id = $3 AND p.period_ref = $4
        GROUP BY r.id, r.sequence, r.status, p.id
        ORDER BY r.sequence`,
      [[second.run_id, third.run_id], month.person.id, month.contract.id, P5_PERIOD_MAY],
    )
    // Independent oracle: 290 basic − 102 P-7 + 80 personal allowance = 268 on both
    // replacement sequences. R3 inherits the single line from latest version R2.
    expect(rows).toEqual([
      { sequence: 2, run_status: 'completed', net: '268.0000', component_count: 1, amounts: ['-102.0000'] },
      { sequence: 3, run_status: 'frozen', net: '268.0000', component_count: 1, amounts: ['-102.0000'] },
    ])
  })

  it('uses the carried P-7 amount when reconciling a transmitted outdated frozen run', async () => {
    const { month, period } = await seedMay()
    const positiveCategory = month.lookups.settlementCategoryIds[0]
    if (!positiveCategory) throw new Error('seedLookupsFixture returned no positive settlement category id')
    const source = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const sourceSlipId = await slipOf(source.run_id, month.person.id)
    await createApprovedComponent({
      payslip_id: sourceSlipId,
      settlement_category_id: positiveCategory,
      amount: '64.1700',
      target_period: P5_PERIOD_MAY,
      reason: 'Approved earning included in the transmitted source amount',
    }, CTX)

    const operator = await app.asStaff()
    const frozen = await operator.agent.post(`/api/payroll/runs/${source.run_id}/freeze`)
      .set('Idempotency-Key', 'p7-outdated-transmitted-source')
      .send({ reason: 'تجميد نسخة الدفع قبل التحويل' })
    expect(frozen.status, frozen.text).toBe(201)

    const { rows: sourceTotals } = await ownerPool().query<{
      gross: string
      deductions: string
      net: string
    }>(
      'SELECT gross::text, deductions::text, net::text FROM payslip WHERE id = $1',
      [sourceSlipId],
    )
    const sourceTotalsRow = sourceTotals[0]
    if (!sourceTotalsRow) throw new Error('the frozen source slip has no totals')
    const settlement = await seedSettlementFixture({
      personId: month.person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [sourceSlipId],
      gross: sourceTotalsRow.gross,
      deductions: sourceTotalsRow.deductions,
      net: sourceTotalsRow.net,
      settled: true,
    })
    const instruction = await seedPaymentInstructionFixture({
      settlementId: settlement.id,
      personId: month.person.id,
      channel: 'bank',
      channelData: { bank_id: 'P7-CARRY-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'CARRIED COMPONENT' },
    })
    await seedPaymentFileFixture({
      channel: 'bank',
      scopeRef: P5_PERIOD_MAY,
      instructionIds: [instruction.id],
      status: 'transmitted',
    })

    await seedContractAllowanceFixture({
      contractId: month.contract.id,
      allowanceTypeId: month.lookups.allowanceTypeIds[0]!,
      scope: 'personal',
      amount: '10.0000',
      validFrom: '2026-05-01',
    })
    const second = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const third = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    const frozenThird = await operator.agent.post(`/api/payroll/runs/${third.run_id}/freeze`)
      .set('Idempotency-Key', 'p7-outdated-transmitted-successor')
      .send({ reason: 'تجميد النسخة المصححة بعد انتقال بند الفروقات' })
    expect(frozenThird.status, frozenThird.text).toBe(201)

    const { rows: carried } = await ownerPool().query<{ run_id: string; sequence: number; amount: string }>(
      `SELECT r.id AS run_id, r.sequence, l.exact_amount::numeric(30, 4)::text AS amount
         FROM payroll_run r
         JOIN payslip p ON p.payroll_run_id = r.id
         JOIN payslip_line l ON l.payslip_id = p.id AND l.line_type = 'settlement_component'
        WHERE r.id = ANY($1::text[]) AND p.person_id = $2 AND p.period_ref = $3
        ORDER BY r.sequence, l.sequence`,
      [[second.run_id, third.run_id], month.person.id, P5_PERIOD_MAY],
    )
    expect(carried).toEqual([
      { run_id: second.run_id, sequence: 2, amount: '64.1700' },
      { run_id: third.run_id, sequence: 3, amount: '64.1700' },
    ])

    const listed = await operator.agent.get('/api/payroll/transmitted-differences')
    expect(listed.status, listed.text).toBe(200)
    const difference = (listed.body.rows as Array<Record<string, unknown>>)
      .find((row) => row['new_payroll_run_id'] === third.run_id && row['old_settlement_id'] === settlement.id)
    // Independent oracle: F1 paid TRUNC(290 + 64.17, 2) = 354.17; R3 owes
    // 290 + 64.17 + 10 = 364.17, so the transmitted difference is exactly +10.00.
    expect(difference).toMatchObject({
      old_net: '354.1700',
      new_net: '364.1700',
      signed_delta: '10.0000',
      status: 'open',
    })
  })

  it('never carries across a frozen payment version (the close, PD-374)', async () => {
    const { month, period, negativeCategory } = await seedMay()
    const payment = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)
    await createApprovedComponent({
      payslip_id: await slipOf(payment.run_id, month.person.id),
      settlement_category_id: negativeCategory,
      amount: '-102.0000',
      target_period: P5_PERIOD_MAY,
      reason: 'Paid with the closed version',
    }, CTX)
    await ownerPool().query(
      `UPDATE payroll_run SET status = 'frozen', frozen = true WHERE id = $1`,
      [payment.run_id],
    )
    const reopened = await createPayrollRunService().start({
      accounting_period_id: period.id,
      version_kind: 'payment',
    }, CTX)

    expect(await componentsOf(reopened.run_id, month.person.id)).toEqual([
      { status: 'computed', net: '290.0000', amounts: [] },
    ])
  })
})
