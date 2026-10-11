import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSettlementComponentService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { readSlipTotals } from '../../../src/money/payroll/slip-totals.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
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
    const component = await createSettlementComponentService().create({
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
    const component = await createSettlementComponentService().create({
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
})
