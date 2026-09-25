/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:20 and manual step at :39.
 * Pins spec.md §2.5 and P8-RULINGS.md R-8. At entry and at post, the service reuses
 * PeriodClosed details `{period_id, year_month, status}` and names فروقات. No money golden.
 * P8-T05 owes both guards; all persons and periods are synthetic.
 */
import { expect, it } from 'vitest'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
} from '../../../src/surfaces/migration/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, openAndEnterMigrationBatch, seedMigrationActors, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('rejects plan entry when the person’s department is already closed at the cutover month', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const subject = world.batchPlanSubjects[0]
  const input = world.planInputs[0]
  if (!subject || !input) throw new Error('synthetic closed-period entry subject missing')
  const departmentId = subject.contract.departmentId
  if (!departmentId) throw new Error('synthetic closed-period subject requires a department')
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-09', status: 'closed' })
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة اختبار اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/post-close-entry.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const error = await expectServiceError(
    () => createOpeningBalancePlanService().create(batch.id, input, migrationWriteContext(actors.entererId)),
    { status: 409, code: 'OpeningBalanceAfterClose', details: { period_id: period.id, year_month: '2026-09', status: 'closed' } },
  )
  expect((error as Error).message).toMatch(/فروقات/)
  expect((error as Error).message).toMatch(/overrides|تجاوز/i)
})

it('rejects post when a closed period at or after cutover appeared after plan entry', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const entered = await openAndEnterMigrationBatch(world, actors)
  await verifyPlans(entered.plans, actors.verifierId)
  await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
  const subject = world.batchPlanSubjects[0]
  if (!subject) throw new Error('synthetic closed-period post subject missing')
  const departmentId = subject.contract.departmentId
  if (!departmentId) throw new Error('synthetic closed-period subject requires a department')
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: '2026-10', status: 'closed' })
  const error = await expectServiceError(
    () => createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(actors.posterId)),
    { status: 409, code: 'OpeningBalanceAfterClose', details: { period_id: period.id, year_month: '2026-10', status: 'closed' } },
  )
  expect((error as Error).message).toMatch(/فروقات/)
  expect((error as Error).message).toMatch(/overrides|تجاوز/i)
})

it('allows a closed 2026-08 period because it precedes the 2026-09 cutover', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const subject = world.batchPlanSubjects[0]
  if (!subject?.contract.departmentId) throw new Error('synthetic prior-close subject has no department')
  await seedAccountingPeriodFixture({ departmentId: subject.contract.departmentId, yearMonth: '2026-08', status: 'closed' })
  const entered = await openAndEnterMigrationBatch(world, actors)
  expect(entered.plans).toHaveLength(60)
  await verifyPlans(entered.plans, actors.verifierId)
  await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
  const posted = await createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(actors.posterId))
  expect(posted.posted_plan_count).toBe(60)
})
