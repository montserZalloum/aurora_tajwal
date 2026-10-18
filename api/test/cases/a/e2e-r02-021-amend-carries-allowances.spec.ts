import { describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createAllowanceCalculator } from '../../../src/money/payroll/allowances.factories.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createPayrollSlipReadService } from '../../../src/money/payroll/run/reads.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import {
  P5_PERIOD_MAY,
  payslipLines as rawPayslipLines,
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { ownerPool } from '../../setup.js'

/**
 * E2E-R02-021 — QA Run 02 retest D612: an E-3 amendment closed the contract and inserted the
 * successor but re-keyed nothing that hangs off the contract except the days (E2E-R02-016):
 * the person's recurring `contract_allowance` rows stayed on the ended predecessor, so the run
 * after the amendment silently paid less (net 494.46 -> 464.46: the +30 personal allowance).
 *
 * The carried allowance is ONE allowance split by the amendment, so a month that holds both
 * parts must pay it once: `allowances/calculator.ts` prices a chain of contiguous same-scope
 * windows as segments of one figure (flat: by calendar days of the month each covers;
 * general: worked days ÷ the chain's pattern days). Golden, May 2026 (Fri 1 = rest, 26
 * pattern work days, 12 before the 16th and 14 from it; 15 + 16 calendar days of 31):
 *   · personal 30  → 30 × 15/31 = 14.5161 (predecessor) + 30 × 16/31 = 15.4838 (successor)
 *   · general 50   → 50 × 12/26 = 23.0769 + 50 × 14/26 = 26.9230
 */
type Line = { id: string; line_type: string; amount: string; quantity_seconds: string | null; trace_id: string | null }
const payslipLines = async (id: string): Promise<Line[]> => (await rawPayslipLines(id)) as unknown as Line[]

const CTX: WriteContext = {
  actorId: 'r02-021',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'r02-021-amend-allowances',
}
const BOUNDARY = '2026-05-16'

type Org = {
  legalEntityId: string
  clientId: string
  siteId: string
  openDepartmentId: string
  workPackageId: string
}

function actor(org: Org): ScopeContext {
  return {
    principal: {
      userAccountId: 'R02021ACTOR00000000000000',
      realm: 'staff',
      roles: ['hr'],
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

const near = (actual: string | number | undefined, expected: number) =>
  Math.abs(Number(actual) - expected) < 0.0002

async function seedAmended() {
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
  const ctx = actor(month.org)
  // `created_by` on contract_allowance is an FK to user_account.
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', 'r02-021-actor', 'r02-021-actor', 'active', 'r02-021') ON CONFLICT DO NOTHING`,
    [ctx.principal.userAccountId],
  )
  const service = createContractService()
  const base = { valid_from: '2026-01-01', reason: 'E2E-R02-021 witness' }
  await service.createAllowance(month.contract.id, { ...base, scope: 'personal', amount: '30.0000', valid_to: null, note: 'بدل شخصي' }, ctx)
  await service.createAllowance(month.contract.id, { ...base, scope: 'general', amount: '50.0000', valid_to: '2026-12-31', note: null }, ctx)
  // A window that has not started yet at the boundary: it belongs to the successor whole.
  await service.createAllowance(month.contract.id, { ...base, scope: 'purpose', amount: '10.0000', valid_from: '2026-06-01', valid_to: null, note: null }, ctx)

  const types = await seedLeaveTypesFixture()
  // Keep these unrelated ownership rows on the fixture's Friday rest day. G-93 now correctly
  // halts payroll when approved paid leave overlaps positive attendance; these two requests
  // only prove which contract owns dates before and after the amendment boundary.
  const leaveAfter = await seedLeaveRequestFixture({
    personId: month.person.id, contractId: month.contract.id, leaveTypeId: types['ANNUAL']!,
    from: '2026-05-22', to: '2026-05-22', days: 1, status: 'approved',
  })
  const leaveBefore = await seedLeaveRequestFixture({
    personId: month.person.id, contractId: month.contract.id, leaveTypeId: types['ANNUAL']!,
    from: '2026-05-01', to: '2026-05-01', days: 1, status: 'approved',
  })

  const result = await service.amend(
    month.contract.id,
    { effective_from: BOUNDARY, changes: { pay_rate: '900.0000' }, reason: 'E2E-R02-021 witness' },
    ctx,
  )
  return { month, successorId: result.successor.id, leaveAfter, leaveBefore }
}

async function allowancesOf(contractId: string) {
  const { rows } = await ownerPool().query<{
    scope: string; amount: string; valid_from: string; valid_to: string | null; note: string | null
  }>(
    `SELECT scope, amount::text AS amount, valid_from::text AS valid_from, valid_to::text AS valid_to, note
       FROM contract_allowance WHERE employment_contract_id = $1 ORDER BY scope, valid_from`,
    [contractId],
  )
  return rows
}

describe('E2E-R02-021 · an amendment carries the recurring allowances (and dated leave) to the successor', () => {
  it('copies each live allowance to the successor from the boundary, clips the predecessor, moves not-yet-started ones whole', async () => {
    const { month, successorId } = await seedAmended()
    expect(await allowancesOf(month.contract.id)).toEqual([
      { scope: 'general', amount: '50.0000', valid_from: '2026-01-01', valid_to: BOUNDARY, note: null },
      { scope: 'personal', amount: '30.0000', valid_from: '2026-01-01', valid_to: BOUNDARY, note: 'بدل شخصي' },
    ])
    expect(await allowancesOf(successorId)).toEqual([
      { scope: 'general', amount: '50.0000', valid_from: BOUNDARY, valid_to: '2026-12-31', note: null },
      { scope: 'personal', amount: '30.0000', valid_from: BOUNDARY, valid_to: null, note: 'بدل شخصي' },
      { scope: 'purpose', amount: '10.0000', valid_from: '2026-06-01', valid_to: null, note: null },
    ])
  })

  it('the next month still pays the allowances on the successor', async () => {
    const { month, successorId } = await seedAmended()
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: successorId, personId: month.person.id, periodRef: '2026-07' },
      CTX,
    )
    const byType = Object.fromEntries(lines.map((l) => [l.lineType, Number(l.exactAmount)]))
    expect(byType['allowance_personal']).toBe(30)
    expect(byType['allowance_purpose']).toBe(10)
  })

  it('the boundary month pays each allowance ONCE across the two slips, split by the days each contract covers', async () => {
    const { month, successorId } = await seedAmended()
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    await completeDepartmentDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const started = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const linesOf = async (contractId: string) => {
      const { rows } = await ownerPool().query<{ id: string }>(
        `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
        [started.run_id, contractId],
      )
      return payslipLines(rows[0]!.id)
    }
    const oldLines = await linesOf(month.contract.id)
    const newLines = await linesOf(successorId)
    const amount = (lines: typeof oldLines, type: string) => lines.find((l) => l.line_type === type)?.amount
    expect(near(amount(oldLines, 'allowance_personal'), 14.5161), 'old personal ' + amount(oldLines, 'allowance_personal')).toBe(true)
    expect(near(amount(newLines, 'allowance_personal'), 15.4838), 'new personal ' + amount(newLines, 'allowance_personal')).toBe(true)
    expect(near(amount(oldLines, 'allowance_general'), 23.0769), 'old general ' + amount(oldLines, 'allowance_general')).toBe(true)
    expect(near(amount(newLines, 'allowance_general'), 26.923), 'new general ' + amount(newLines, 'allowance_general')).toBe(true)

    // BD-B10 / PD-594 / PRD §4.5: P-4 follows the LINE trace. The old personal
    // segment must explain its own 15 calendar days out of 31 and the amount the
    // line builder truncated, instead of opening the salary pricer's trace.
    const oldSlip = (await ownerPool().query<{ id: string }>(
      `SELECT id FROM payslip WHERE payroll_run_id = $1 AND employment_contract_id = $2`,
      [started.run_id, month.contract.id],
    )).rows[0]!
    const trace = await createPayrollSlipReadService().trace(actor(month.org), oldSlip.id)
    const personal = oldLines.find((line) => line.line_type === 'allowance_personal')!
    const basic = oldLines.find((line) => line.line_type === 'basic')!
    const personalTrace = trace.lines.find((line) => line.line_id === personal.id)!
    expect(personal.trace_id).not.toBe(basic.trace_id)
    expect(personalTrace.trace_id).toBe(personal.trace_id)
    expect(JSON.stringify(personalTrace.steps)).toContain('2026-05-01')
    expect(JSON.stringify(personalTrace.steps)).toContain('2026-05-15')
    expect(JSON.stringify(personalTrace.steps)).toContain('15/31')
    expect(JSON.stringify(personalTrace.steps)).toContain('14.5161')
    expect(JSON.stringify(personalTrace.steps)).not.toContain('basic_hours')
    const general = oldLines.find((line) => line.line_type === 'allowance_general')!
    const generalTrace = trace.lines.find((line) => line.line_id === general.id)!
    expect(general.trace_id).not.toBe(basic.trace_id)
    expect(generalTrace.trace_id).toBe(general.trace_id)
    expect(JSON.stringify(generalTrace.steps)).toContain('worked_days')
    expect(JSON.stringify(generalTrace.steps)).toContain('pattern_days')
    expect(JSON.stringify(generalTrace.steps)).toContain('23.0769')
  })

  it('leave requests dated wholly on/after the boundary follow the successor; earlier ones stay', async () => {
    const { month, successorId, leaveAfter, leaveBefore } = await seedAmended()
    const { rows } = await ownerPool().query<{ id: string; employment_contract_id: string }>(
      `SELECT id, employment_contract_id FROM leave_request WHERE person_id = $1`,
      [month.person.id],
    )
    const owner = Object.fromEntries(rows.map((r) => [r.id, r.employment_contract_id]))
    expect(owner[leaveAfter.id]).toBe(successorId)
    expect(owner[leaveBefore.id]).toBe(month.contract.id)
  })

  it('an E-3 allowance amendment inside the month (same contract) is one allowance split, not two full ones', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      contractFrom: '2026-01-01',
      primary: true,
    })
    const ctx = actor(month.org)
    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ($1, 'staff', 'r02-021-actor', 'r02-021-actor', 'active', 'r02-021') ON CONFLICT DO NOTHING`,
      [ctx.principal.userAccountId],
    )
    const service = createContractService()
    const created = await service.createAllowance(
      month.contract.id,
      { scope: 'personal', amount: '50.0000', valid_from: '2026-01-01', valid_to: null, note: null, reason: 'w' },
      ctx,
    )
    await service.amendAllowance(
      month.contract.id,
      created.id,
      { effective_from: BOUNDARY, changes: { scope: 'personal', amount: '60.0000' }, reason: 'raise' } as never,
      ctx,
    )
    const lines = await createAllowanceCalculator().compute(
      { employmentContractId: month.contract.id, personId: month.person.id, periodRef: P5_PERIOD_MAY },
      CTX,
    )
    const personal = lines.filter((l) => l.lineType === 'allowance_personal')
    expect(personal).toHaveLength(2)
    // 50 × 15/31 + 60 × 16/31: the month pays ONE allowance whose rate changed on the 16th.
    const total = personal.reduce((sum, l) => sum + Number(l.exactAmount), 0)
    expect(near(total, 50 * (15 / 31) + 60 * (16 / 31))).toBe(true)
  })
})
