/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:20.
 * Pins spec.md §1.1 and P8-RULINGS.md R-7. SICK/BEREAVEMENT/UNPAID return 422
 * OpeningLeaveDoesNotCarry; ANNUAL is posted through LeaveBalanceService.opening and
 * exposes available = opening_days. The first synthetic ANNUAL row carries 1.00 day.
 * P8-T05 owns the migration/post bridge; the balance is a synthetic subject.
 */
import { expect, it } from 'vitest'
import { createMigrationControlTotalService, createOpeningBalanceBatchService, createOpeningBalancePlanService, createOpeningBalancePostingService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, seedMigrationActors, tableCount, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('rejects non-carrying leave kinds and posts annual days through the leave opening service', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const subject = world.batchPlanSubjects[0]
  if (!subject) throw new Error('synthetic annual-leave subject missing')
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة إجازة اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/leave.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  for (const code of ['SICK', 'BEREAVEMENT', 'UNPAID']) {
    const leaveTypeId = world.leaveTypeIds[code]
    if (!leaveTypeId) throw new Error(`synthetic leave type ${code} missing`)
    const input = { person_id: subject.person.id, employment_contract_id: subject.contract.id, source_ref: `SYNTHETIC/leave/${code}`, kind: 'leave_balance' as const, days: '1.00', leave_type_id: leaveTypeId, contract_year_anchor: '2026-01-01' }
    await expectServiceError(
      () => createOpeningBalancePlanService().create(batch.id, input, migrationWriteContext(actors.entererId)),
      { status: 422, code: 'OpeningLeaveDoesNotCarry' },
    )
  }
  const planService = createOpeningBalancePlanService()
  const entered = []
  for (const row of world.planInputs) entered.push(await planService.create(batch.id, row, migrationWriteContext(actors.entererId)))
  const annual = world.planInputs.find((row) => row.kind === 'leave_balance' && row.leave_type_id === world.leaveTypeIds.ANNUAL)
  if (!annual || annual.kind !== 'leave_balance') throw new Error('synthetic ANNUAL plan missing')
  const plan = entered.find((row) => row.kind === 'leave_balance')
  if (!plan) throw new Error('synthetic ANNUAL plan row missing')
  await verifyPlans(entered, actors.verifierId)
  await createMigrationControlTotalService().supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  await createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId))
  const { rows } = await ownerPool().query<{ available: string; opening_days: string }>(
    'SELECT available::text, opening_days::text FROM leave_balance WHERE person_id = $1 AND leave_type_id = $2',
    [plan.person_id, plan.leave_type_id],
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]?.available).toBe(plan.days)
  expect(rows[0]?.opening_days).toBe(plan.days)
  expect(await tableCount("SELECT count(DISTINCT entity_id) FROM audit_event WHERE reason_code_id = $1 AND action = 'apply' AND entity_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $2)", [world.reasonCodeIds['MIG-OPENING-POST'], batch.id])).toBe(60)
})
