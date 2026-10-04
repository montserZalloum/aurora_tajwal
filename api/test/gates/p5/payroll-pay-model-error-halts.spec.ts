import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

const evaluatorControl = vi.hoisted(() => ({ fail: false }))

vi.mock('../../../src/money/payroll/pay-model.factories.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/money/payroll/pay-model.factories.js')>()
  return {
    ...actual,
    createPayrollEvaluator: () => {
      const evaluator = actual.createPayrollEvaluator()
      return {
        ...evaluator,
        async evaluate(...args: Parameters<typeof evaluator.evaluate>) {
          if (evaluatorControl.fail) throw new Error('P500 injected unexpected pay-model failure')
          return evaluator.evaluate(...args)
        },
      }
    },
  }
})

const CTX: WriteContext = {
  actorId: 'p500-pay-model-error',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p500-pay-model-error-witness',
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
      userAccountId: 'P500ERROR0000000000000000000',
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
    asOf: '2026-05-31',
  }
}

afterEach(() => {
  evaluatorControl.fail = false
})

describe('gate p5 · unexpected pay-model errors halt one contract instead of failing payroll start', () => {
  it('returns a named pay_model_error in the P-2 run response and persists a halted contract slip', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شفتات',
      payRateKind: 'monthly',
      payRate: '763.0000',
      ssRegisteredWage: '763.0000',
      contractFrom: '2026-05-01',
      primary: true,
    })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    evaluatorControl.fail = true
    const started = await createPayrollRunService().start(
      { accounting_period_id: period.id, version_kind: 'payment' },
      CTX,
    )

    const { rows: slips } = await ownerPool().query<{
      status: string
      halt_reason: string | null
      gross: string
    }>(
      `SELECT status, halt_reason, gross::text AS gross
         FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, month.contract.id],
    )
    expect(slips).toEqual([{ status: 'halted', halt_reason: 'pay_model_error', gross: '0.0000' }])

    const response = await createPayrollRunService().get(actor(month.org), started.run_id)
    expect(response.run.status).toBe('halted')
    expect(response.halts).toContainEqual(
      expect.objectContaining({
        person_id: month.person.id,
        person_name_ar: month.person.nameAr,
        employment_contract_id: month.contract.id,
        reason: 'pay_model_error',
      }),
    )
  })
})
