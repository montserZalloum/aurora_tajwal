import { BlockingItems, SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { seedDailySheetFixture } from '../../fixtures/p3/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  seedAccountingPeriodFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CYCLE_START = '2026-04-15'
const CYCLE_END = '2026-05-15'
const RATE_CHANGE = '2026-05-01'
const STANDARD_DAY_HOURS = 12
const OLD_DAILY_RATE = '40.0000'
const NEW_DAILY_RATE = '60.0000'

const RUN_CTX: WriteContext = {
  actorId: 'p5-cycle-successor-gates',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-cycle-successor-gates',
}

const FLAT_CYCLE: RuleSpec = {
  kind: 'pay_model',
  targeting: {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ],
  },
  priority: 2,
  scopeLevel: SCOPE_LEVELS.system,
  templateId: payModelTemplateId('flat_cycle'),
  parameters: { standard_day_hours: STANDARD_DAY_HOURS },
}

function contractActor(org: OrgFixture, additionalDepartmentId?: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'P5CYCLECHAINACTOR0000000000',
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
      ...(additionalDepartmentId === undefined
        ? []
        : [{ kind: 'department' as const, ref: additionalDepartmentId }]),
      { kind: 'work_package', ref: org.workPackageId },
    ],
    asOf: RATE_CHANGE,
  }
}

async function makeCycle(month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>) {
  return seedPayCycleFixture({
    kind: 'free_date',
    periodStart: CYCLE_START,
    periodEnd: CYCLE_END,
    endMode: 'planned_editable',
    status: 'open',
    declaredStandardDayHours: STANDARD_DAY_HOURS,
    participants: [
      {
        contractId: month.contract.id,
        personId: month.person.id,
        routing: 'direct',
        personalDailyRate: OLD_DAILY_RATE,
      },
    ],
  })
}

async function seedSuccessorMonth(
  successorId: string,
  month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>,
  approvalState: 'completed' | 'unsigned' = 'completed',
) {
  return seedPayrollMonthFixture({
    period: '2026-05',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: NEW_DAILY_RATE,
    hoursPerDay: STANDARD_DAY_HOURS,
    restWeekdays: [],
    workedDays: [],
    secondsByDay: { 2: STANDARD_DAY_HOURS * HOUR },
    contractId: successorId,
    personId: month.person.id,
    org: month.org,
    ssEnrolled: false,
    approvalState,
  })
}

async function successorDayId(contractId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = '2026-05-02'::date`,
    [contractId],
  )
  const id = rows[0]?.id
  if (!id) throw new Error(`no successor attendance record for ${contractId}`)
  return id
}

async function expectSuccessorApprovalBlock(action: () => Promise<unknown>, recordId: string): Promise<void> {
  let error: unknown
  try {
    await action()
  } catch (caught) {
    error = caught
  }
  expect(error).toBeInstanceOf(BlockingItems)
  const items = (error as BlockingItems).details['items'] as Array<{
    kind: string
    days: Array<{ attendance_record_id: string; entry_date: string; reason: string }>
  }>
  const blocker = items.find((item) => item.kind === 'unapproved_days')
  expect(blocker?.days).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        attendance_record_id: recordId,
        entry_date: '2026-05-02',
        reason: 'unsigned',
      }),
    ]),
  )
}

describe('G-86 · cycle contract successors remain inside cycle controls', () => {
  it('blocks P-2 and freeze on an unsigned successor day and names its attendance record', async () => {
    await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE] })
    const predecessor = await seedPayrollMonthFixture({
      period: '2026-04',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: OLD_DAILY_RATE,
      hoursPerDay: STANDARD_DAY_HOURS,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: { 30: STANDARD_DAY_HOURS * HOUR },
      contractFrom: CYCLE_START,
      primary: true,
      ssEnrolled: false,
    })
    const cycle = await makeCycle(predecessor)
    const amended = await createContractService().amend(
      predecessor.contract.id,
      {
        effective_from: RATE_CHANGE,
        changes: { pay_rate: NEW_DAILY_RATE },
        reason: 'cycle successor approval-gate regression fixture',
      },
      contractActor(predecessor.org),
    )
    const successor = await seedSuccessorMonth(amended.successor.id, predecessor, 'unsigned')
    await seedDailySheetFixture({
      departmentId: successor.department.id,
      siteId: successor.contract.siteId,
      sheetDate: '2026-05-02',
      status: 'open',
    })
    const recordId = await successorDayId(amended.successor.id)

    await expectSuccessorApprovalBlock(
      () => createPayrollRunService().start({ pay_cycle_id: cycle.id, version_kind: 'payment' }, RUN_CTX),
      recordId,
    )

    const completedRun = await seedPayrollRunFixture({
      payCycleId: cycle.id,
      versionKind: 'payment',
      status: 'completed',
    })
    await expectSuccessorApprovalBlock(
      () => createPayrollRunService().freeze(
        completedRun.id,
        { reason: 'تحقق اعتماد يوم العقد اللاحق' },
        RUN_CTX,
      ),
      recordId,
    )
  })

  it('refuses start when a successor moved to a closed department for the cycle end month', async () => {
    await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE] })
    const predecessor = await seedPayrollMonthFixture({
      period: '2026-04',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: OLD_DAILY_RATE,
      hoursPerDay: STANDARD_DAY_HOURS,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: { 30: STANDARD_DAY_HOURS * HOUR },
      contractFrom: CYCLE_START,
      primary: true,
      ssEnrolled: false,
    })
    const cycle = await makeCycle(predecessor)
    const successorDepartmentId = predecessor.org.closedDepartmentId
    const amended = await createContractService().amend(
      predecessor.contract.id,
      {
        effective_from: RATE_CHANGE,
        changes: { department_id: successorDepartmentId, pay_rate: NEW_DAILY_RATE },
        reason: 'cycle successor department-lock regression fixture',
      },
      contractActor(predecessor.org, successorDepartmentId),
    )
    await seedSuccessorMonth(amended.successor.id, predecessor)
    await seedAccountingPeriodFixture({
      departmentId: successorDepartmentId,
      yearMonth: '2026-05',
      status: 'closed',
    })

    await expect(
      createPayrollRunService().start({ pay_cycle_id: cycle.id, version_kind: 'payment' }, RUN_CTX),
    ).rejects.toMatchObject({
      code: 'BookingMonthLocked',
      status: 409,
      messageAr: expect.stringContaining('2026-05'),
    })
  })
})
