import { describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  payslipLines as rawPayslipLines,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-R02-020 — QA Run 02 retest D609: after a MID-MONTH E-3 amendment the predecessor
 * (`status = 'ended'`, `effective_to` = the boundary) still owns the days BEFORE the
 * boundary, but the payroll loader read `status = 'active'` contracts only, so those days
 * were in no payslip (12 days / 87.75 basic hours unpaid; basic 247.98 against ~438).
 *
 * The convention the rest of the code follows (contract.repository.ts, cohort-source.ts):
 * liveness on a date is the half-open RANGE, never the status column — an ended contract is
 * the one that pays the days it was live for. Golden, hand-stated (May 2026, 31 calendar
 * days, monthly denominator 31 × 8 = 248 h; 1 May is a Friday = rest day):
 * The monthly basic line pays basic + rest-day + holiday hours (evaluator.ts `formulaExpr`),
 * the rest day being paid at its pattern length, so per contract:
 *   · 1–15 May (predecessor, 600): 12 work + 3 rest (Fri 1, 8, 15) = 15 × 8 = 120 h
 *       → 600 / 248 × 120 = 290.3225 (trunc 4);  basic-hours quantity = 12 × 8 h
 *   · 16–31 May (successor, 900): 14 work + 2 rest (Fri 22, 29) = 16 × 8 = 128 h
 *       → 900 / 248 × 128 = 464.5161 (trunc 4);  basic-hours quantity = 14 × 8 h
 *   · whole person 754.8386, against 464.5161 before the fix (the successor alone).
 */
type Line = { line_type: string; amount: string; quantity_seconds: string | null }
const payslipLines = async (id: string): Promise<Line[]> => (await rawPayslipLines(id)) as unknown as Line[]

const CTX: WriteContext = {
  actorId: 'r02-020',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'r02-020-amend-predecessor-days',
}
const BOUNDARY = '2026-05-16'

function actor(orgIds: {
  legalEntityId: string
  clientId: string
  siteId: string
  openDepartmentId: string
  workPackageId: string
}): ScopeContext {
  return {
    principal: {
      userAccountId: 'R02020ACTOR00000000000000',
      realm: 'staff',
      roles: ['hr'],
      permissions: [...PERMISSIONS],
      legalEntityId: orgIds.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: orgIds.legalEntityId },
      { kind: 'client', ref: orgIds.clientId },
      { kind: 'site', ref: orgIds.siteId },
      { kind: 'department', ref: orgIds.openDepartmentId },
      { kind: 'work_package', ref: orgIds.workPackageId },
    ],
    asOf: BOUNDARY,
  }
}

const near = (actual: string | number | undefined, expected: number) =>
  Math.abs(Number(actual) - expected) < 0.0002

async function seedMonth(closeInstead: boolean) {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    contractFrom: '2026-01-01',
    ssEnrolled: true,
    ssRegisteredWage: '600.0000',
    primary: true,
  })
  let successorId: string | null = null
  if (closeInstead) {
    // Termination-style end: the contract simply ends at the boundary (status -> ended).
    await createContractService().close(
      month.contract.id,
      { effective_to: BOUNDARY, reason_code_id: await seedReasonCode({ domain: 'contract_close', code: 'R02020' }), note: null },
      actor(month.org),
    )
  } else {
    const result = await createContractService().amend(
      month.contract.id,
      { effective_from: BOUNDARY, changes: { pay_rate: '900.0000' }, reason: 'E2E-R02-020 witness' },
      actor(month.org),
    )
    successorId = result.successor.id
  }
  await createClassificationRunner().run({ scope: 'person', ref: month.person.id, period: P5_PERIOD_MAY }, CTX)
  await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  const started = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  return { month, successorId, runId: started.run_id }
}

async function slipOf(runId: string, contractId: string) {
  const { rows } = await ownerPool().query<{ id: string; gross: string; net: string; is_person_primary: boolean }>(
    `SELECT id, gross::text AS gross, net::text AS net, is_person_primary
       FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
    [runId, contractId],
  )
  return rows[0]
}

describe('E2E-R02-020 · a contract ended mid-month still pays its own days', () => {
  it('amend on the 16th: the predecessor pays 1-15 May at 600, the successor 16-31 May at 900; SS once on the successor', async () => {
    const { month, successorId, runId } = await seedMonth(false)
    const oldSlip = await slipOf(runId, month.contract.id)
    const newSlip = await slipOf(runId, successorId!)
    expect(oldSlip, 'the ended predecessor is priced for its days').toBeDefined()
    expect(newSlip, 'the successor is priced from effective_from').toBeDefined()

    const oldLines = await payslipLines(oldSlip!.id)
    const newLines = await payslipLines(newSlip!.id)
    const oldBasic = oldLines.find((l) => l.line_type === 'basic')
    const newBasic = newLines.find((l) => l.line_type === 'basic')
    expect(Number(oldBasic?.quantity_seconds)).toBe(12 * 8 * HOUR)
    expect(Number(newBasic?.quantity_seconds)).toBe(14 * 8 * HOUR)
    expect(near(oldBasic?.amount, 290.3225), `old basic ${oldBasic?.amount}`).toBe(true)
    expect(near(newBasic?.amount, 464.5161), `new basic ${newBasic?.amount}`).toBe(true)

    // Person-level money (SS) lands on the declared primary = the successor, ONCE.
    const ss = [...oldLines, ...newLines].filter((l) => l.line_type.startsWith('ss'))
    expect(ss.length).toBeGreaterThan(0)
    expect(oldLines.some((l) => l.line_type.startsWith('ss')), 'no SS on the predecessor slip').toBe(false)
    expect(newSlip!.is_person_primary).toBe(true)
    expect(oldSlip!.is_person_primary).toBe(false)

    // The person's total pay: both parts, and a sane (positive) net.
    const grossSum = Number(oldSlip!.gross) + Number(newSlip!.gross)
    expect(grossSum).toBeGreaterThan(754.8)
    expect(Number(oldSlip!.net) + Number(newSlip!.net)).toBeGreaterThan(0)
  })

  it('a plain close (termination-style) on the 16th: the closed contract still pays 1-15 May', async () => {
    const { month, runId } = await seedMonth(true)
    const slip = await slipOf(runId, month.contract.id)
    expect(slip, 'the closed contract is priced for its live days').toBeDefined()
    const basic = (await payslipLines(slip!.id)).find((l) => l.line_type === 'basic')
    expect(Number(basic?.quantity_seconds)).toBe(12 * 8 * HOUR)
    expect(near(basic?.amount, 290.3225), `basic ${basic?.amount}`).toBe(true)
    // the sole slip of the person carries the person-level lines.
    expect(slip!.is_person_primary).toBe(true)
  })
})
