import { describe, expect, it } from 'vitest'
import { Money } from '@tajwal/contracts'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { createTraceStore } from '../../../src/kernel/rules/index.js'
import { createBillingRunService } from '../../../src/money/billing/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_JULY,
  seedAccountingPeriodFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import type { PayrollMonthFixture } from '../../fixtures/p5/month.js'
import { ownerPool } from '../../setup.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

const CTX: WriteContext = {
  actorId: 'gd-money-g91-g92-runner',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'gd-money-g91-g92-monthly-basic',
}
const ACTOR_ID = 'GDMONEYG91G9200000000000000'
const MAY = '2026-05'
const JULY = P5_PERIOD_JULY
const LEAVE_DAY = 27
const JULY_WORKDAYS = Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => {
  return new Date(Date.UTC(2026, 6, day)).getUTCDay() !== 5
})

async function actor(org: OrgFixture, asOf: string): Promise<ScopeContext> {
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', 'gd-money-g91-g92-actor', 'gd-money-g91-g92-actor', 'active', 'G-91/G-92')
     ON CONFLICT DO NOTHING`,
    [ACTOR_ID],
  )
  return {
    principal: {
      userAccountId: ACTOR_ID,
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
    asOf,
  }
}

async function seedMonthly(options: {
  period: string
  payRate: string
  workedDays?: readonly number[]
  restWeekdays?: readonly number[]
  acceptOutOfRosterDays?: readonly number[]
  org?: OrgFixture
}): Promise<PayrollMonthFixture> {
  return seedPayrollMonthFixture({
    period: options.period,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: options.payRate,
    hoursPerDay: 8,
    restWeekdays: options.restWeekdays ?? [5],
    contractFrom: '2026-01-01',
    ssEnrolled: false,
    primary: true,
    classify: false,
    ...(options.workedDays ? { workedDays: options.workedDays } : {}),
    ...(options.acceptOutOfRosterDays ? { acceptOutOfRosterDays: options.acceptOutOfRosterDays } : {}),
    ...(options.org ? { org: options.org } : {}),
  })
}

async function amend(
  contractId: string,
  org: OrgFixture,
  effectiveFrom: string,
  payRate?: string,
): Promise<string> {
  const result = await createContractService().amend(
    contractId,
    {
      effective_from: effectiveFrom,
      changes: { device_work_code: 'CEMO-P', ...(payRate === undefined ? {} : { pay_rate: payRate }) },
      reason: 'Owner-approved G-91/G-92 regression witness',
    },
    await actor(org, effectiveFrom),
  )
  if (!result.successor?.id) throw new Error('contract amendment did not return its successor')
  return result.successor.id
}

async function seedLeave(
  month: PayrollMonthFixture,
  contractId: string,
  dates: readonly string[],
  annualTypeId: string,
): Promise<void> {
  for (const date of dates) {
    await seedLeaveRequestFixture({
      personId: month.person.id,
      contractId,
      leaveTypeId: annualTypeId,
      from: date,
      to: date,
      days: '1.00',
      status: 'approved',
      countsTowardRestWeek: true,
    })
  }
}

async function prepareDepartment(org: OrgFixture, period: string): Promise<void> {
  await createClassificationRunner().run(
    { scope: 'department', ref: org.openDepartmentId, period },
    CTX,
  )
  await completeDepartmentDaysFixture({
    departmentId: org.openDepartmentId,
    yearMonth: period,
    materializeMissingAttendance: false,
  })
}

async function startPaymentRun(org: OrgFixture, period: string): Promise<string> {
  const accountingPeriod = await seedAccountingPeriodFixture({
    departmentId: org.openDepartmentId,
    yearMonth: period,
  })
  const started = await createPayrollRunService().start(
    { accounting_period_id: accountingPeriod.id, version_kind: 'payment' },
    CTX,
  )
  return started.run_id
}

async function monetaryLines(runId: string, personId: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    line_type: string
    amount: string
    exact_amount: string
    quantity_seconds: string | null
    trace_id: string | null
  }>(
    `SELECT p.employment_contract_id, l.line_type, l.amount::text AS amount,
            l.quantity_seconds::text AS quantity_seconds,
            l.exact_amount::text AS exact_amount, l.trace_id
       FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
       JOIN employment_contract c ON c.id = p.employment_contract_id
      WHERE p.payroll_run_id = $1 AND p.person_id = $2
        AND l.line_type IN ('basic', 'leave_pay')
      ORDER BY c.effective_from, l.sequence`,
    [runId, personId],
  )
  return rows
}

async function restEntitlementLines(runId: string, personId: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    entitled_seconds: string
    completion_ratio: string
    quantity_seconds: string | null
  }>(
    `SELECT p.employment_contract_id, re.entitled_seconds::text AS entitled_seconds,
            re.completion_ratio::text AS completion_ratio,
            rest_line.quantity_seconds::text AS quantity_seconds
       FROM rest_entitlement re
       JOIN payslip p ON p.id = re.payslip_id
       LEFT JOIN LATERAL (
         SELECT l.quantity_seconds FROM payslip_line l
          WHERE l.payslip_id = p.id AND l.line_type = 'rest_entitlement'
          ORDER BY l.sequence LIMIT 1
       ) rest_line ON true
      WHERE p.payroll_run_id = $1 AND p.person_id = $2
      ORDER BY p.employment_contract_id`,
    [runId, personId],
  )
  return rows
}

function storedTotal(amounts: readonly string[]): string {
  return Money.sum(amounts.map((amount) => Money.of(amount, 4)), 4).toString()
}

describe('G-91/G-92 · one person-month basic entitlement split across lines and contract versions', () => {
  it('G-91: paid leave, normal pay, and settlement keep exact monthly totals at 4 dp', async () => {
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annualTypeId = leaveTypes.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const paidLeaveCases = [
      { salary: '500.0000', leaveDates: ['2026-05-04'], basic: '483.8709', leaves: ['16.1291'], total: '500.0000' },
      { salary: '840.0000', leaveDates: ['2026-05-04'], basic: '812.9032', leaves: ['27.0968'], total: '840.0000' },
      { salary: '960.0000', leaveDates: ['2026-05-04', '2026-05-05'], basic: '898.0645', leaves: ['30.9677', '30.9678'], total: '960.0000' },
    ] as const
    let org: OrgFixture | undefined
    const subjects: Array<{
      personId: string
    }> = []
    for (const item of paidLeaveCases) {
      const allDays = Array.from({ length: 31 }, (_, index) => index + 1)
      const absentDays = item.leaveDates.map((date) => Number(date.slice(-2)))
      const month = await seedMonthly({
        period: MAY,
        payRate: item.salary,
        restWeekdays: [],
        workedDays: allDays.filter((day) => !absentDays.includes(day)),
        ...(org ? { org } : {}),
      })
      org ??= month.org
      await seedLeave(month, month.contract.id, item.leaveDates, annualTypeId)
      subjects.push({ personId: month.person.id })
    }
    const normal = await seedMonthly({
      period: MAY,
      payRate: '600.0000',
      restWeekdays: [],
      ...(org ? { org } : {}),
    })
    org ??= normal.org
    if (!org) throw new Error('G-91 fixtures did not produce an organization')

    await prepareDepartment(org, MAY)
    const runId = await startPaymentRun(org, MAY)
    for (let index = 0; index < paidLeaveCases.length; index += 1) {
      const expected = paidLeaveCases[index]!
      const subject = subjects[index]!
      const lines = await monetaryLines(runId, subject.personId)
      expect(lines.map((line) => [line.line_type, line.amount])).toEqual([
        ['basic', expected.basic],
        ...expected.leaves.map((amount) => ['leave_pay', amount]),
      ])
      expect(storedTotal(lines.map((line) => line.amount))).toBe(expected.total)
      const finalTraceId = lines.at(-1)?.trace_id
      if (!finalTraceId) throw new Error('the final basic/leave line has no trace')
      const finalTrace = await createTraceStore().get(finalTraceId)
      expect(finalTrace?.steps.some((step) => step.label === 'split_truncation_carry')).toBe(true)
    }

    const { rows: arbitraryCentLines } = await ownerPool().query<{ id: string }>(
      `SELECT l.id FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = ANY($2::text[])
          AND l.line_type IN ('difference_positive', 'difference_negative', 'settlement_component')
          AND l.amount IN (0.0100, -0.0100)`,
      [runId, subjects.map((subject) => subject.personId)],
    )
    expect(arbitraryCentLines).toEqual([])

    const normalLines = await monetaryLines(runId, normal.person.id)
    expect(normalLines.map((line) => [line.line_type, line.amount])).toEqual([['basic', '600.0000']])
    expect(storedTotal(normalLines.map((line) => line.amount))).toBe('600.0000')

    await freezePaymentRunForTest(runId, CTX)
    const assembled = await createSettlementService().assemble(
      { period: MAY, person_id: subjects[0]!.personId },
      CTX,
    )
    expect(assembled.settlement.net).toBe('500.0000')
    const settled = await createSettlementService().settle(assembled.settlement.id, CTX)
    expect(settled.settlement.net_payable).toBe('500.00')
  }, 120_000)

  it('G-92: same-rate amendments on day 2, mid-month, and the last day preserve the month ratio; a real rate change keeps each rate', async () => {
    await seedPayrollRuleLayer()
    const leaveTypes = await seedLeaveTypesFixture()
    const annualTypeId = leaveTypes.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const scenarios = [
      { name: 'absence', leave: false, omit: true, expected: '952.1153' },
      { name: 'paid leave', leave: true, omit: true, expected: '990.2000' },
      { name: 'no absence', leave: false, omit: false, expected: '990.2000' },
    ] as const
    const amendmentDates = ['2026-07-02', '2026-07-16', '2026-07-31'] as const
    let org: OrgFixture | undefined
    const pairs: Array<{
      scenario: string
      amendmentDate: string
      control: { personId: string }
      amended: { personId: string }
      expected: string
    }> = []

    for (const scenario of scenarios) {
      for (const amendmentDate of amendmentDates) {
        const workedDays = JULY_WORKDAYS.filter((day) => !(scenario.omit && day === LEAVE_DAY))
        const control = await seedMonthly({
          period: JULY,
          payRate: '990.2000',
          workedDays,
          ...(org ? { org } : {}),
        })
        org ??= control.org
        if (scenario.leave) await seedLeave(control, control.contract.id, ['2026-07-27'], annualTypeId)

        const amended = await seedMonthly({
          period: JULY,
          payRate: '990.2000',
          workedDays,
          org,
        })
        const successorId = await amend(amended.contract.id, amended.org, amendmentDate)
        const leaveContractId = amendmentDate <= '2026-07-27' ? successorId : amended.contract.id
        if (scenario.leave) await seedLeave(amended, leaveContractId, ['2026-07-27'], annualTypeId)
        pairs.push({
          scenario: scenario.name,
          amendmentDate,
          control: { personId: control.person.id },
          amended: { personId: amended.person.id },
          expected: scenario.expected,
        })
      }
    }

    // PD-747: a salary change starts a new group and retains the pre-existing segment-local
    // completion result: 500×8/248 + 600×(192 + 40×24/25)/248.
    const rateChangeDays = JULY_WORKDAYS.filter((day) => day !== LEAVE_DAY)
    const rateChange = await seedMonthly({
      period: JULY,
      payRate: '500.0000',
      workedDays: rateChangeDays,
      org,
    })
    const rateSuccessorId = await amend(rateChange.contract.id, rateChange.org, '2026-07-02', '600.0000')

    if (!org) throw new Error('G-92 fixtures did not produce an organization')
    await prepareDepartment(org, JULY)
    const runId = await startPaymentRun(org, JULY)

    for (const pair of pairs) {
      const controlLines = await monetaryLines(runId, pair.control.personId)
      const amendedLines = await monetaryLines(runId, pair.amended.personId)
      expect(storedTotal(controlLines.map((line) => line.amount)), `${pair.scenario} control`).toBe(pair.expected)
      expect(storedTotal(amendedLines.map((line) => line.amount)), `${pair.scenario} amendment ${pair.amendmentDate}`).toBe(pair.expected)
      expect(storedTotal(amendedLines.map((line) => line.amount))).toBe(
        storedTotal(controlLines.map((line) => line.amount)),
      )
      expect(amendedLines.filter((line) => line.line_type === 'basic')).toHaveLength(2)
      expect(amendedLines.some((line) => line.line_type === 'settlement_component')).toBe(false)
    }

    const rateLines = await monetaryLines(runId, rateChange.person.id)
    expect(rateLines.filter((line) => line.line_type === 'basic').map((line) => line.amount)).toEqual([
      '16.1290',
      '557.4193',
    ])
    expect(storedTotal(rateLines.map((line) => line.amount))).toBe('573.5483')
    expect(rateLines.map((line) => line.employment_contract_id).toSorted()).toEqual(
      [rateChange.contract.id, rateSuccessorId].toSorted(),
    )
  }, 180_000)

  it.each([
    { label: 'unamended month', amended: false },
    { label: 'same-rate amendment on day 2', amended: true },
  ])('F1: preserves PD-407 folded rest-day work with paid leave in the $label', async ({ amended }) => {
    await seedPayrollRuleLayer({ parameters: { rest_day_multiplier: { enabled: false } } })
    const leaveTypes = await seedLeaveTypesFixture()
    const annualTypeId = leaveTypes.ANNUAL
    if (!annualTypeId) throw new Error('seedLeaveTypesFixture returned no ANNUAL id')

    const workedDays = Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => {
      return new Date(Date.UTC(2026, 4, day)).getUTCDay() !== 5 && day !== 4
    }).concat(1)
    const month = await seedMonthly({
      period: MAY,
      payRate: '500.0000',
      workedDays,
      acceptOutOfRosterDays: [1],
    })
    const leaveContractId = amended
      ? await amend(month.contract.id, month.org, '2026-05-02')
      : month.contract.id
    await seedLeave(month, leaveContractId, ['2026-05-04'], annualTypeId)
    await prepareDepartment(month.org, MAY)
    const runId = await startPaymentRun(month.org, MAY)

    const lines = await monetaryLines(runId, month.person.id)
    expect(lines.filter((line) => line.line_type === 'basic').reduce(
      (sum, line) => sum + BigInt(line.quantity_seconds ?? '0'), 0n,
    )).toBe(208n * 3600n)
    expect(storedTotal(lines.map((line) => line.amount))).toBe('516.1290')
  }, 120_000)

  it('F3: same-rate chain keeps payslip rest lines, entitlement rows, and billed rest aligned', async () => {
    await seedPayrollRuleLayer()
    const workedDays = JULY_WORKDAYS.filter((day) => day !== LEAVE_DAY)
    const control = await seedMonthly({ period: JULY, payRate: '990.2000', workedDays })
    const amended = await seedMonthly({
      period: JULY,
      payRate: '990.2000',
      workedDays,
      org: control.org,
    })
    const successorId = await amend(amended.contract.id, amended.org, '2026-07-02')

    // The payroll month fixture omits billing work-package links; attach these controls to the
    // seeded organisation's package so P-7 can read their payroll rest entitlement.
    await ownerPool().query(
      'UPDATE employment_contract SET work_package_id = $2 WHERE id = ANY($1::text[])',
      [[control.contract.id, amended.contract.id, successorId], control.org.workPackageId],
    )
    await ownerPool().query(
      'UPDATE commercial_contract SET bills_rest_pay = true WHERE id = $1',
      [control.org.commercialContractId],
    )
    await prepareDepartment(control.org, JULY)
    const runId = await startPaymentRun(control.org, JULY)

    const controlRest = await restEntitlementLines(runId, control.person.id)
    const amendedRest = await restEntitlementLines(runId, amended.person.id)
    expect(controlRest.every((line) => line.quantity_seconds === line.entitled_seconds)).toBe(true)
    expect(amendedRest.every((line) => line.quantity_seconds === line.entitled_seconds)).toBe(true)
    expect(controlRest.reduce((sum, line) => sum + BigInt(line.entitled_seconds), 0n)).toBe(
      (40n * 3600n * 25n) / 26n,
    )
    expect(amendedRest.reduce((sum, line) => sum + BigInt(line.entitled_seconds), 0n)).toBe(
      controlRest.reduce((sum, line) => sum + BigInt(line.entitled_seconds), 0n),
    )

    await freezePaymentRunForTest(runId, CTX)
    await createBillingRunService().start(
      { scope: { commercial_contract_id: control.org.commercialContractId }, period: JULY },
      CTX,
    )
    const { rows: billed } = await ownerPool().query<{ employment_contract_id: string; quantity_seconds: string }>(
      `SELECT employment_contract_id, quantity_seconds::text AS quantity_seconds FROM billing_line
        WHERE commercial_contract_id = $1 AND source_kind = 'rest_pay'
          AND status <> 'void' AND employment_contract_id = ANY($2::text[])
        ORDER BY employment_contract_id`,
      [control.org.commercialContractId, [control.contract.id, amended.contract.id, successorId]],
    )
    const controlBilled = billed
      .filter((line) => line.employment_contract_id === control.contract.id)
      .reduce((sum, line) => sum + BigInt(line.quantity_seconds), 0n)
    const amendedBilled = billed
      .filter((line) => line.employment_contract_id !== control.contract.id)
      .reduce((sum, line) => sum + BigInt(line.quantity_seconds), 0n)
    expect(controlBilled).toBe((40n * 3600n * 25n) / 26n)
    expect(amendedBilled).toBe(controlBilled)
  }, 180_000)
})
