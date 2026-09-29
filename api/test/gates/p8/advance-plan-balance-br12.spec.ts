/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:19; spec.md §1.1.
 * Pins P8-RULINGS.md R-6: 1,000.0000 splits to 333.3333 / 333.3333 / 333.3334; Σ mismatch
 * is 422 InstallmentsDoNotSum; posted-before-cutover dates are before September and scheduled
 * dates are September or later; the remaining balance is 666.6667; the September payroll pass
 * produces advance_repayment 333.3333 when the synthetic net is 480.0000; all-posted plans
 * become completed (R-6:90). All amounts are decimal strings and all subjects are synthetic.
 */
import { expect, it } from 'vitest'
import { createAdvanceService } from '../../../src/money/payroll/advances.factories.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
} from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, seedMigrationActors, seedSeptemberPayrollSubject, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('enforces BR-12 installment totals and due periods, reads 666.6667, and prices September at 333.3333', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const subject = world.batchPlanSubjects[0]
  const advance = world.planInputs.find((row) => row.kind === 'advance_plan' && row.person_id === subject?.person.id)
  if (!subject || !advance || advance.kind !== 'advance_plan') throw new Error('synthetic BR-12 plan missing')
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة BR-12 اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/br12.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const plans = createOpeningBalancePlanService()
  await expectServiceError(
    () => plans.create(batch.id, {
      ...advance,
      source_ref: `${advance.source_ref}/zero-generated-installment`,
      amount: '0.0001',
      voucher_no: 'SYN-MIG-BR12-ZERO-SPLIT',
      installments: undefined,
      installments_total: 2,
      installments_posted: 0,
    }, migrationWriteContext(actors.entererId)),
    { status: 422, code: 'InstallmentsDoNotSum' },
  )
  const badSum = { ...advance, installments: advance.installments?.map((row, index) => index === 2 ? { ...row, amount: '333.3333' } : row) }
  await expectServiceError(
    () => plans.create(batch.id, badSum, migrationWriteContext(actors.entererId)),
    { status: 422, code: 'InstallmentsDoNotSum' },
  )
  const badDate = { ...advance, installments: advance.installments?.map((row, index) => index === 1 ? { ...row, due_period: '2026-08' } : row) }
  const duePeriodError = await expectServiceError(
    () => plans.create(batch.id, badDate, migrationWriteContext(actors.entererId)),
    { status: 422 },
  )
  expect((duePeriodError as Error).message).toContain('due_period')
  expect(badDate.installments?.[1]?.state).toBe('scheduled')

  const entered = [] as Awaited<ReturnType<typeof plans.create>>[]
  for (const input of world.planInputs) entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
  const listedPlans = await plans.list(batch.id, await migrationReadContext(actors.entererId))
  const listedAdvance = listedPlans.find((plan) => plan.kind === 'advance_plan' && plan.person_id === subject.person.id)
  expect(listedAdvance?.installments?.map((row) => row.sequence)).toEqual([1, 2, 3])
  expect(listedAdvance?.installments?.map((row) => row.amount)).toEqual(['333.3333', '333.3333', '333.3334'])
  expect(listedAdvance?.installments?.every((row) => typeof row.amount === 'string')).toBe(true)
  expect(listedAdvance?.installments?.map((row) => row.state)).toEqual(['posted_before_cutover', 'scheduled', 'scheduled'])
  expect(listedAdvance?.installments?.[0]?.posted_reference).toBe(advance.installments?.[0]?.posted_reference)
  if (!listedAdvance) throw new Error('synthetic BR-12 advance missing from plan read')
  const fetchedAdvance = await plans.get(listedAdvance.id, await migrationReadContext(actors.entererId))
  expect(fetchedAdvance.installments).toEqual(listedAdvance.installments)
  await verifyPlans(entered, actors.verifierId)
  await createMigrationControlTotalService().supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  await createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId))

  expect(advance.installments?.map((row) => row.amount)).toEqual(['333.3333', '333.3333', '333.3334'])
  expect(advance.installments?.map((row) => row.due_period)).toEqual(['2026-08', '2026-09', '2026-10'])
  const migrated = await ownerPool().query<{ id: string; posted_ref: Record<string, unknown> | null }>(
    `SELECT id, posted_ref FROM opening_balance_plan
      WHERE batch_id = $1 AND person_id = $2 AND kind = 'advance_plan'`, [batch.id, subject.person.id],
  )
  const advanceId = String(migrated.rows[0]?.posted_ref?.advance_id)
  const service = createAdvanceService()
  const balance = await service.list(await migrationReadContext(actors.posterId, '2026-09-30'), { person: subject.person.id, page: 1, limit: 50 })
  expect(balance.totals.outstanding_total).toBe('666.6667')

  const payslip = await seedSeptemberPayrollSubject(subject)
  const lineInput = await service.repaymentLines({
    personId: subject.person.id,
    yearMonth: '2026-09',
    payrollRunId: payslip.payrollRunId,
    slips: [{
      payslipId: payslip.payslipId,
      employmentContractId: subject.contract.id,
      accountingPeriodId: payslip.accountingPeriodId,
      payCycleId: null,
      netSoFar: '480.0000',
      isPersonPrimary: true,
    }],
    primaryPayslipId: payslip.payslipId,
    resolved: {},
    taxableBase: '480.0000',
    resolvedRuleIds: {},
  }, migrationWriteContext(actors.posterId))
  const repayment = lineInput.find((row) => row.lineType === 'advance_repayment')
  expect(repayment?.exactAmount).toBe('333.3333')
  expect(repayment?.advanceInstallmentIds).toEqual([`${advanceId}:2`])

  const completedPerson = world.batchPlanSubjects[1]
  if (!completedPerson) throw new Error('synthetic all-posted advance person missing')
  const completedPlan = await ownerPool().query<{ posted_ref: Record<string, unknown> | null }>(
    `SELECT posted_ref FROM opening_balance_plan
      WHERE batch_id = $1 AND person_id = $2 AND kind = 'advance_plan'`, [batch.id, completedPerson.person.id],
  )
  const completedId = String(completedPlan.rows[0]?.posted_ref?.advance_id)
  const completed = await ownerPool().query<{ status: string }>('SELECT status FROM advance WHERE id = $1', [completedId])
  expect(completed.rows[0]?.status).toBe('completed')
})

it('generates BR-12 defaults when only amount and installment counts are supplied', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const subject = world.subjects[24]
  if (!subject) throw new Error('synthetic default-schedule subject missing')
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة افتراضات BR-12 اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/br12-defaults.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const plan = await createOpeningBalancePlanService().create(batch.id, {
    person_id: subject.person.id,
    employment_contract_id: subject.contract.id,
    source_ref: 'SYNTHETIC/BR-12/default-installments',
    kind: 'advance_plan',
    amount: '1000.0000',
    voucher_no: 'SYN-MIG-DEFAULT-1000',
    voucher_date: '2026-08-01',
    disbursed_channel: 'bank',
    installments_total: 3,
    installments_posted: 1,
  }, migrationWriteContext(actors.entererId))
  const generatedInstallments = await ownerPool().query<{ sequence: number; amount: string; due_period: string }>(
    'SELECT sequence, amount::text, due_period FROM opening_balance_installment WHERE plan_id = $1 ORDER BY sequence',
    [plan.id],
  )
  expect(generatedInstallments.rows).toEqual([
    { sequence: 1, amount: '333.3333', due_period: '2026-08' },
    { sequence: 2, amount: '333.3333', due_period: '2026-09' },
    { sequence: 3, amount: '333.3334', due_period: '2026-10' },
  ])
})
