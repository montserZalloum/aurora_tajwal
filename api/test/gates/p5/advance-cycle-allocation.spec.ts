import { describe, expect, it } from 'vitest'
import { createAdvanceService, type PersonLevelPassInput } from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { releaseProvisionalAdvancePostings } from '../../../src/money/payroll/advances/service.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  seedAccountingPeriodFixture,
  seedAdvanceFixture,
  seedPayCycleFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'p5-advance-cycle-allocation',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-advance-cycle-allocation',
}

function passInput(options: {
  personId: string
  contractId: string
  yearMonth: string
  runId: string
  accountingPeriodId: string | null
  payCycleId: string | null
  netSoFar?: string
}): PersonLevelPassInput {
  const payslipId = `P5-ADV-${options.runId}`
  return {
    personId: options.personId,
    yearMonth: options.yearMonth,
    payrollRunId: options.runId,
    slips: [{
      payslipId,
      employmentContractId: options.contractId,
      accountingPeriodId: options.accountingPeriodId,
      payCycleId: options.payCycleId,
      netSoFar: options.netSoFar ?? '600.0000',
      isPersonPrimary: true,
    }],
    primaryPayslipId: payslipId,
    resolved: {},
    taxableBase: '0.0000',
    resolvedRuleIds: {},
  } as PersonLevelPassInput
}

async function createDueMayAdvance(personId: string, voucherNo: string): Promise<string> {
  return (await seedAdvanceFixture({
    personId,
    requestedAmount: '100.0000',
    approvedAmount: '100.0000',
    status: 'disbursed',
    voucherNo,
    installments: [{ sequence: 1, duePeriod: '2026-05', amount: '100.0000' }],
  })).id
}

async function recordRecovery(options: {
  runId: string
  personId: string
  contractId: string
  legalEntityId: string
  period: string
  amount: string
  ids: string[]
  cycleId?: string | null
}): Promise<void> {
  const slip = await seedPayslipFixture({
    payrollRunId: options.runId,
    personId: options.personId,
    contractId: options.contractId,
    periodRef: options.period,
    gross: '600.0000',
    deductions: options.amount,
    net: String((600 - Number(options.amount)).toFixed(4)),
    isPrimary: true,
    lines: [{ lineType: 'advance_repayment', exactAmount: options.amount }],
  })
  const markContext = { ...CTX, legalEntityId: options.legalEntityId, payrollRunId: options.runId } as WriteContext
  await createAdvanceService().markPosted(
    [{ advanceInstallmentIds: options.ids, payslipLineId: slip.lineIds[0]! }],
    markContext,
  )
}

async function eventTypes(advanceId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ event_type: string }>(
    `SELECT event_type FROM advance_instalment_allocation_event
      WHERE advance_id = $1 ORDER BY occurred_at, id`,
    [advanceId],
  )
  return rows.map((row) => row.event_type)
}

describe('G-88 · one due instalment belongs to one monthly run or cycle half', () => {
  it('recovers a monthly-only due instalment once and records allocation plus recovery', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'running' })
    const advanceId = await createDueMayAdvance(month.person.id, 'P5-G88-MONTH-ONLY')
    const lines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: run.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(lines.map((line) => line.exactAmount)).toEqual(['100.0000'])
    await recordRecovery({ runId: run.id, personId: month.person.id, contractId: month.contract.id, legalEntityId: month.org.legalEntityId, period: '2026-05', amount: '100.0000', ids: lines[0]!.advanceInstallmentIds })
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'recovered'])
  })

  it('does not let a monthly-kind cycle take the monthly run’s due instalment', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    await seedPayCycleFixture({
      kind: 'monthly',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'running' })
    await createDueMayAdvance(month.person.id, 'P5-G88-MONTHLY-KIND-CYCLE')

    const lines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: run.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )

    expect(lines.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('leaves a due instalment with the monthly run while an overlapping free-date cycle is draft', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'draft',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'running' })
    await createDueMayAdvance(month.person.id, 'P5-G88-DRAFT-OWNS-NOTHING')

    const lines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: run.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )

    expect(lines.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('keeps a monthly recovery claimed if its overlapping draft cycle is opened later', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'draft',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const monthlyRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, status: 'running' })
    const cycleRun = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id, status: 'running' })
    const advanceId = await createDueMayAdvance(month.person.id, 'P5-G88-OPEN-AFTER-MONTHLY')

    const monthlyLines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: monthlyRun.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(monthlyLines.map((line) => line.exactAmount)).toEqual(['100.0000'])
    await recordRecovery({
      runId: monthlyRun.id,
      personId: month.person.id,
      contractId: month.contract.id,
      legalEntityId: month.org.legalEntityId,
      period: '2026-05',
      amount: '100.0000',
      ids: monthlyLines[0]!.advanceInstallmentIds,
    })
    await ownerPool().query(`UPDATE pay_cycle SET status = 'open' WHERE id = $1`, [cycle.id])

    const cycleLines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: cycleRun.id, accountingPeriodId: null, payCycleId: cycle.id }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )

    expect(cycleLines).toHaveLength(0)
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'recovered'])
  })

  it('leaves a cycle participant’s May instalment to the overlapping cycle half', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'open',
      participants: [{
        contractId: month.contract.id,
        personId: month.person.id,
        routing: 'direct',
      }],
    })
    const mayPeriod = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: '2026-05',
    })
    const monthlyRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: mayPeriod.id })
    const cycleRun = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id })
    await createDueMayAdvance(month.person.id, 'P5-G88-MONTH-CYCLE')

    const monthlyLines = await createAdvanceService().repaymentLines(
      passInput({
        personId: month.person.id,
        contractId: month.contract.id,
        yearMonth: '2026-05',
        runId: monthlyRun.id,
        accountingPeriodId: mayPeriod.id,
        payCycleId: null,
      }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    const cycleLines = await createAdvanceService().repaymentLines(
      passInput({
        personId: month.person.id,
        contractId: month.contract.id,
        yearMonth: '2026-05',
        runId: cycleRun.id,
        accountingPeriodId: null,
        payCycleId: cycle.id,
      }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )

    expect(monthlyLines, 'May monthly payroll must not take the cycle-owned instalment').toHaveLength(0)
    expect(cycleLines.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('leaves a secondary-only cycle participant’s recovery to the primary monthly run', async () => {
    await seedPayrollRuleLayer()
    const primary = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      primary: true,
      classify: false,
    })
    const secondary = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      personId: primary.person.id,
      org: primary.org,
      jobTitleId: primary.lookups.jobTitleIds[1],
      classify: false,
    })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      participants: [{ contractId: secondary.contract.id, personId: primary.person.id, routing: 'direct' }],
    })
    const cycleRun = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id })
    const monthlyPeriod = await seedAccountingPeriodFixture({ departmentId: primary.department.id, yearMonth: '2026-05' })
    const monthlyRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: monthlyPeriod.id })
    await createDueMayAdvance(primary.person.id, 'P5-G88-SECONDARY-CYCLE')

    const cyclePass = passInput({
      personId: primary.person.id,
      contractId: secondary.contract.id,
      yearMonth: '2026-05',
      runId: cycleRun.id,
      accountingPeriodId: null,
      payCycleId: cycle.id,
    })
    cyclePass.primaryPayslipId = null
    cyclePass.slips[0]!.isPersonPrimary = false
    const cycleLines = await createAdvanceService().repaymentLines(
      cyclePass,
      { ...CTX, legalEntityId: primary.org.legalEntityId },
    )
    const monthlyLines = await createAdvanceService().repaymentLines(
      passInput({
        personId: primary.person.id,
        contractId: primary.contract.id,
        yearMonth: '2026-05',
        runId: monthlyRun.id,
        accountingPeriodId: monthlyPeriod.id,
        payCycleId: null,
      }),
      { ...CTX, legalEntityId: primary.org.legalEntityId },
    )

    expect(cycleLines).toHaveLength(0)
    expect(monthlyLines.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('assigns April and May due instalments to the two halves of one P-9 run', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const cycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'open',
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id, status: 'running' })
    await seedAdvanceFixture({
      personId: month.person.id,
      requestedAmount: '200.0000',
      approvedAmount: '200.0000',
      status: 'disbursed',
      voucherNo: 'P5-G88-TWO-HALVES',
      installments: [
        { sequence: 1, duePeriod: '2026-04', amount: '100.0000' },
        { sequence: 2, duePeriod: '2026-05', amount: '100.0000' },
      ],
    })
    const april = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-04', runId: run.id, accountingPeriodId: null, payCycleId: cycle.id }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    const may = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: run.id, accountingPeriodId: null, payCycleId: cycle.id }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(april.map((line) => line.exactAmount)).toEqual(['100.0000'])
    expect(may.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('chooses one owner when two participating cycles overlap the same due month', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: '2026-05',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
    })
    const participant = {
      contractId: month.contract.id,
      personId: month.person.id,
      routing: 'direct' as const,
    }
    const earlierCycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-01',
      periodEnd: '2026-05-31',
      endMode: 'planned_editable',
      status: 'open',
      participants: [participant],
    })
    const laterCycle = await seedPayCycleFixture({
      kind: 'free_date',
      periodStart: '2026-04-15',
      periodEnd: '2026-05-15',
      endMode: 'planned_editable',
      status: 'open',
      participants: [participant],
    })
    const earlierRun = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: earlierCycle.id })
    const laterRun = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: laterCycle.id })
    await createDueMayAdvance(month.person.id, 'P5-G88-OVERLAP-CYCLES')

    const laterLines = await createAdvanceService().repaymentLines(
      passInput({
        personId: month.person.id,
        contractId: month.contract.id,
        yearMonth: '2026-05',
        runId: laterRun.id,
        accountingPeriodId: null,
        payCycleId: laterCycle.id,
      }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    const earlierLines = await createAdvanceService().repaymentLines(
      passInput({
        personId: month.person.id,
        contractId: month.contract.id,
        yearMonth: '2026-05',
        runId: earlierRun.id,
        accountingPeriodId: null,
        payCycleId: earlierCycle.id,
      }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )

    expect(laterLines, 'the earliest participating cycle owns the May half').toHaveLength(0)
    expect(earlierLines.map((line) => line.exactAmount)).toEqual(['100.0000'])
  })

  it('releases an unpaid allocation when a payment run is discarded, then gives it to its successor', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const discarded = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'failed' })
    const successor = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 2, status: 'running' })
    const advanceId = await createDueMayAdvance(month.person.id, 'P5-G88-DISCARDED')
    const first = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: discarded.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(first).toHaveLength(1)
    await inTransaction((tx) => releaseProvisionalAdvancePostings(tx, successor.id, month.org.legalEntityId, CTX.actorId, CTX.realm))
    const next = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: successor.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(next.map((line) => line.exactAmount)).toEqual(['100.0000'])
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'released', 'allocation'])
  })

  it('re-owns a posted provisional recovery on a new version and leaves a frozen recovery with its original owner', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const firstRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'completed' })
    const secondRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 2, status: 'running' })
    const advanceId = await createDueMayAdvance(month.person.id, 'P5-G88-RERUN')
    const first = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: firstRun.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    await recordRecovery({ runId: firstRun.id, personId: month.person.id, contractId: month.contract.id, legalEntityId: month.org.legalEntityId, period: '2026-05', amount: '100.0000', ids: first[0]!.advanceInstallmentIds })
    await inTransaction((tx) => releaseProvisionalAdvancePostings(tx, secondRun.id, month.org.legalEntityId, CTX.actorId, CTX.realm))
    const second = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: secondRun.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(second.map((line) => line.exactAmount)).toEqual(['100.0000'])
    expect((await eventTypes(advanceId)).filter((type) => type === 'recovered')).toHaveLength(1)
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'recovered', 'released', 'allocation'])
  })

  it('carries whole instalments beyond the PD-394 net cap to the next month, without a second claim', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const firstRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 1, status: 'running' })
    const secondRun = await seedPayrollRunFixture({ versionKind: 'payment', accountingPeriodId: period.id, sequence: 2, status: 'running' })
    const advance = await seedAdvanceFixture({
      personId: month.person.id,
      requestedAmount: '100.0000',
      approvedAmount: '100.0000',
      status: 'disbursed',
      voucherNo: 'P5-G88-NET-CAP',
      installments: [
        { sequence: 1, duePeriod: '2026-05', amount: '50.0000' },
        { sequence: 2, duePeriod: '2026-05', amount: '50.0000' },
      ],
    })
    const first = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: firstRun.id, accountingPeriodId: period.id, payCycleId: null, netSoFar: '60.0000' }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(first.map((line) => line.exactAmount)).toEqual(['50.0000'])
    const due = await ownerPool().query<{ sequence: number; due_period: string; allocation_payroll_run_id: string | null }>(
      `SELECT sequence, trim(due_period) AS due_period, allocation_payroll_run_id
         FROM advance_installment WHERE advance_id = $1 ORDER BY sequence`,
      [advance.id],
    )
    expect(due.rows).toEqual([
      { sequence: 1, due_period: '2026-05', allocation_payroll_run_id: firstRun.id },
      { sequence: 2, due_period: '2026-06', allocation_payroll_run_id: null },
    ])
    const second = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: secondRun.id, accountingPeriodId: period.id, payCycleId: null }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(second).toHaveLength(0)
    expect(await eventTypes(advance.id)).toEqual(['allocation', 'allocation', 'carried_forward', 'released'])
  })

  it('settles a cycle recovery through P-12 using that cycle’s frozen half slip', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({ period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', classify: false })
    const cycle = await seedPayCycleFixture({ kind: 'free_date', periodStart: '2026-04-15', periodEnd: '2026-05-15', endMode: 'planned_editable', status: 'open', participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }] })
    const run = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id, status: 'frozen' })
    const advanceId = await createDueMayAdvance(month.person.id, 'P5-G88-P12-CYCLE')
    const lines = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: run.id, accountingPeriodId: null, payCycleId: cycle.id }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(lines.map((line) => line.exactAmount)).toEqual(['100.0000'])
    const slip = await seedPayslipFixture({
      payrollRunId: run.id,
      personId: month.person.id,
      contractId: month.contract.id,
      periodRef: '2026-05',
      gross: '600.0000',
      deductions: '100.0000',
      net: '500.0000',
      isPrimary: true,
      lines: [{ lineType: 'advance_repayment', exactAmount: '100.0000' }],
    })
    const markContext = { ...CTX, legalEntityId: month.org.legalEntityId, payrollRunId: run.id } as WriteContext
    await createAdvanceService().markPosted(
      [{ advanceInstallmentIds: lines[0]!.advanceInstallmentIds, payslipLineId: slip.lineIds[0]! }],
      markContext,
    )
    const settlement = await createSettlementService().assemble(
      { pay_cycle_id: cycle.id, person_id: month.person.id },
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(settlement.settlement.payslip_ids).toContain(slip.id)
    expect(settlement.settlement.net).toBe('500.0000')
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'recovered'])

    const successor = await seedPayrollRunFixture({ versionKind: 'payment', payCycleId: cycle.id, sequence: 2, status: 'running' })
    await inTransaction((tx) => releaseProvisionalAdvancePostings(tx, successor.id, month.org.legalEntityId, CTX.actorId, CTX.realm))
    const attemptedSecondRecovery = await createAdvanceService().repaymentLines(
      passInput({ personId: month.person.id, contractId: month.contract.id, yearMonth: '2026-05', runId: successor.id, accountingPeriodId: null, payCycleId: cycle.id }),
      { ...CTX, legalEntityId: month.org.legalEntityId },
    )
    expect(attemptedSecondRecovery).toHaveLength(0)
    expect(await eventTypes(advanceId)).toEqual(['allocation', 'recovered'])
  })
})
