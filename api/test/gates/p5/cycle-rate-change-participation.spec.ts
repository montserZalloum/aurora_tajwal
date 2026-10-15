import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { seedReasonCode, type RuleSpec } from '../../fixtures/p0/index.js'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import { readPayrollClassificationScope } from '../../../src/money/payroll/run/inputs.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CYCLE_START = '2026-04-15'
const CYCLE_END = '2026-05-15'
const RATE_CHANGE = '2026-05-01'
const OLD_DAILY_RATE = '40.0000'
const NEW_DAILY_RATE = '60.0000'
const STANDARD_DAY_HOURS = 12

const RUN_CTX: WriteContext = {
  actorId: 'p5-cycle-rate-chain',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-cycle-rate-chain',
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

function contractActor(org: OrgFixture): ScopeContext {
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
    asOf: RATE_CHANGE,
  }
}

async function seedSuccessorMonth(
  successorId: string,
  month: Awaited<ReturnType<typeof seedPayrollMonthFixture>>,
) {
  await seedPayrollMonthFixture({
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
  })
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

async function basicRows(runId: string) {
  const { rows } = await ownerPool().query<{
    employment_contract_id: string
    period_ref: string
    quantity_seconds: string
    amount: string
  }>(
    `SELECT ps.employment_contract_id, ps.period_ref,
            sum(pl.quantity_seconds)::text AS quantity_seconds,
            sum(pl.amount::numeric)::numeric(18,4)::text AS amount
       FROM payslip ps
       JOIN payslip_line pl ON pl.payslip_id = ps.id AND pl.line_type = 'basic'
      WHERE ps.payroll_run_id = $1
      GROUP BY ps.employment_contract_id, ps.period_ref
     HAVING sum(pl.quantity_seconds) > 0
      ORDER BY ps.period_ref, ps.employment_contract_id`,
    [runId],
  )
  return rows
}

async function runAmendedCycle(amendBeforeCycle: boolean) {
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

  const cycleBeforeAmend = amendBeforeCycle ? null : await makeCycle(predecessor)
  const amended = await createContractService().amend(
    predecessor.contract.id,
    {
      effective_from: RATE_CHANGE,
      changes: { pay_rate: NEW_DAILY_RATE },
      reason: 'P-9 rate-chain regression fixture',
    },
    contractActor(predecessor.org),
  )
  await seedSuccessorMonth(amended.successor.id, predecessor)
  const cycle = cycleBeforeAmend ?? (await makeCycle(predecessor))

  const started = await createPayrollRunService().start(
    { pay_cycle_id: cycle.id, version_kind: 'payment' },
    RUN_CTX,
  )
  return {
    rows: await basicRows(started.run_id),
    contractIds: (await readPayrollClassificationScope(started.run_id)).contractIds,
    predecessorId: predecessor.contract.id,
    successorId: amended.successor.id,
  }
}

describe('G-86 · a free-date cycle follows a dated contract rate chain', () => {
  it.each([
    ['the cycle exists before the E-3 amendment', false],
    ['the E-3 amendment exists before cycle creation', true],
  ])('%s and prices each live contract segment at its own rate', async (_label, amendBeforeCycle) => {
    const result = await runAmendedCycle(amendBeforeCycle)

    expect(result.contractIds).toEqual(expect.arrayContaining([result.predecessorId, result.successorId]))
    expect(result.rows).toEqual([
      {
        employment_contract_id: result.predecessorId,
        period_ref: '2026-04',
        quantity_seconds: String(STANDARD_DAY_HOURS * HOUR),
        amount: OLD_DAILY_RATE,
      },
      {
        employment_contract_id: result.successorId,
        period_ref: '2026-05',
        quantity_seconds: String(STANDARD_DAY_HOURS * HOUR),
        amount: NEW_DAILY_RATE,
      },
    ])
  })

  it('prices an ended participant only through its end date when there is no successor', async () => {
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
    await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'يوميات',
      payRateKind: 'daily',
      payRate: OLD_DAILY_RATE,
      hoursPerDay: STANDARD_DAY_HOURS,
      restWeekdays: [],
      workedDays: [],
      secondsByDay: {
        1: STANDARD_DAY_HOURS * HOUR,
        2: STANDARD_DAY_HOURS * HOUR,
      },
      contractId: predecessor.contract.id,
      personId: predecessor.person.id,
      org: predecessor.org,
      ssEnrolled: false,
    })
    await createContractService().close(
      predecessor.contract.id,
      {
        effective_to: '2026-05-02',
        reason_code_id: await seedReasonCode({ domain: 'contract_close', code: 'G86NOSUCC' }),
        note: null,
      },
      contractActor(predecessor.org),
    )
    await createClassificationRunner().run(
      { scope: 'person', ref: predecessor.person.id, period: '2026-05' },
      RUN_CTX,
    )
    await completeDepartmentDaysFixture({
      departmentId: predecessor.department.id,
      yearMonth: '2026-05',
    })
    const started = await createPayrollRunService().start(
      { pay_cycle_id: cycle.id, version_kind: 'payment' },
      RUN_CTX,
    )

    expect(await basicRows(started.run_id)).toEqual([
      {
        employment_contract_id: predecessor.contract.id,
        period_ref: '2026-04',
        quantity_seconds: String(STANDARD_DAY_HOURS * HOUR),
        amount: OLD_DAILY_RATE,
      },
      {
        employment_contract_id: predecessor.contract.id,
        period_ref: '2026-05',
        quantity_seconds: String(STANDARD_DAY_HOURS * HOUR),
        amount: OLD_DAILY_RATE,
      },
    ])
  })
})
