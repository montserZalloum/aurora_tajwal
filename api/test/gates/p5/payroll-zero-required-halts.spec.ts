import { describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const BOUNDARY = '2026-05-16'
const PREDECESSOR_REST_DATES = Array.from({ length: 15 }, (_, index) =>
  `2026-05-${String(index + 1).padStart(2, '0')}`,
)
const SUCCESSOR_WORK_DAYS = Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => {
  const date = `2026-05-${String(day).padStart(2, '0')}`
  return date >= BOUNDARY && new Date(`${date}T00:00:00Z`).getUTCDay() !== 5
})

const CTX: WriteContext = {
  actorId: 'p500-zero-required',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p500-zero-required-witness',
}

function actor(org: {
  legalEntityId: string
  clientId: string
  siteId: string
  openDepartmentId: string
  workPackageId: string
}): ScopeContext {
  return {
    principal: {
      userAccountId: 'P500ZERO000000000000000000',
      realm: 'staff',
      roles: ['hr', 'payroll_accountant'],
      permissions: [...PERMISSIONS],
      legalEntityId: org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: org.legalEntityId },
      { kind: 'client', ref: org.clientId },
      { kind: 'site', ref: org.siteId },
      { kind: 'department', ref: org.openDepartmentId },
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: BOUNDARY,
  }
}

async function preparePeriod(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>) {
  await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
  return seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
}

async function startRun(periodId: string, versionKind: 'audit' | 'payment') {
  return createPayrollRunService().start(
    { accounting_period_id: periodId, version_kind: versionKind },
    CTX,
  )
}

async function runTotals(runId: string) {
  const { rows } = await ownerPool().query<{ gross: string; deductions: string; net: string }>(
    `SELECT to_char(COALESCE(sum(gross::numeric), 0)::numeric(18,4), 'FM99999999999990.0000') AS gross,
            to_char(COALESCE(sum(deductions::numeric), 0)::numeric(18,4), 'FM99999999999990.0000') AS deductions,
            to_char(COALESCE(sum(net::numeric), 0)::numeric(18,4), 'FM99999999999990.0000') AS net
       FROM payslip WHERE payroll_run_id = $1`,
    [runId],
  )
  return rows[0]!
}

describe('gate p5 · PD-676 zero-required monthly shifts slices', () => {
  it('amends on May 16 with a rest-only predecessor: zero computed, successor paid, and month totals preserved', async () => {
    await seedPayrollRuleLayer()

    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شفتات',
      payRateKind: 'monthly',
      payRate: '763.0000',
      ssRegisteredWage: '763.0000',
      contractFrom: '2026-05-01',
      restDates: PREDECESSOR_REST_DATES,
      primary: true,
    })
    const period = await preparePeriod(month)
    const unamendedStart = await startRun(period.id, 'audit')
    const unamendedTotals = await runTotals(unamendedStart.run_id)
    expect(unamendedTotals.gross).toBe('763.0000')

    const amended = await createContractService().amend(
      month.contract.id,
      {
        effective_from: BOUNDARY,
        changes: { overtime_eligible: false },
        reason: 'P500 zero-required no-attendance witness',
      },
      actor(month.org),
    )
    await createClassificationRunner().run(
      { scope: 'person', ref: month.person.id, period: P5_PERIOD_MAY },
      CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const started = await startRun(period.id, 'payment')

    const { rows: slips } = await ownerPool().query<{
      id: string
      employment_contract_id: string
      status: string
      halt_reason: string | null
      gross: string
      net: string
      is_person_primary: boolean
    }>(
      `SELECT id, employment_contract_id, status, halt_reason, gross::text AS gross,
              net::text AS net, is_person_primary
         FROM payslip WHERE payroll_run_id = $1`,
      [started.run_id],
    )
    const predecessorSlip = slips.find((slip) => slip.employment_contract_id === month.contract.id)
    const successorSlip = slips.find((slip) => slip.employment_contract_id === amended.successor.id)
    expect(predecessorSlip).toMatchObject({
      status: 'computed',
      halt_reason: null,
      gross: '0.0000',
    })
    expect(successorSlip?.status, 'the successor still has an independently priced contract slice').toBe('computed')
    expect(successorSlip).toMatchObject({ gross: '763.0000', is_person_primary: true })
    expect(Number(successorSlip?.net), 'person-level money remains payable on the primary successor slip').toBeGreaterThan(0)

    const { rows: zeroLines } = await ownerPool().query<{
      line_type: string
      quantity_seconds: string
      unit_rate: string | null
      amount: string
    }>(
      `SELECT line_type, quantity_seconds::text AS quantity_seconds,
              unit_rate::text AS unit_rate, amount::text AS amount
         FROM payslip_line WHERE payslip_id = $1`,
      [predecessorSlip!.id],
    )
    expect(zeroLines).toContainEqual({
      line_type: 'basic',
      quantity_seconds: '0',
      unit_rate: null,
      amount: '0.0000',
    })

    const run = await createPayrollRunService().get(actor(month.org), started.run_id)
    expect(run.run.status).toBe('completed')
    expect(run.halts).toEqual([])
    expect(await runTotals(started.run_id)).toEqual(unamendedTotals)
  })

  it('halts only the predecessor when its zero-required rest slice has a paid rest-day attendance row', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شفتات',
      payRateKind: 'monthly',
      payRate: '763.0000',
      ssRegisteredWage: '763.0000',
      contractFrom: '2026-05-01',
      workedDays: [...SUCCESSOR_WORK_DAYS, 5],
      restDates: PREDECESSOR_REST_DATES,
      primary: true,
    })
    const amended = await createContractService().amend(
      month.contract.id,
      {
        effective_from: BOUNDARY,
        changes: { overtime_eligible: false },
        reason: 'P500 zero-required attended-rest witness',
      },
      actor(month.org),
    )
    await createClassificationRunner().run(
      { scope: 'person', ref: month.person.id, period: P5_PERIOD_MAY },
      CTX,
    )
    const period = await preparePeriod(month)
    const started = await startRun(period.id, 'payment')
    const { rows: slips } = await ownerPool().query<{
      id: string
      employment_contract_id: string
      status: string
      halt_reason: string | null
      gross: string
    }>(
      `SELECT id, employment_contract_id, status, halt_reason, gross::text AS gross
         FROM payslip WHERE payroll_run_id = $1`,
      [started.run_id],
    )
    const predecessorSlip = slips.find((slip) => slip.employment_contract_id === month.contract.id)
    const successorSlip = slips.find((slip) => slip.employment_contract_id === amended.successor.id)
    expect(predecessorSlip).toMatchObject({
      status: 'halted',
      halt_reason: 'required_seconds_zero',
      gross: '0.0000',
    })
    expect(successorSlip?.status).toBe('computed')

    const response = await createPayrollRunService().get(actor(month.org), started.run_id)
    expect(response.run.status).toBe('halted')
    expect(response.halts).toContainEqual(
      expect.objectContaining({
        person_id: month.person.id,
        person_name_ar: month.person.nameAr,
        employment_contract_id: month.contract.id,
        reason: 'required_seconds_zero',
      }),
    )
  })
})
