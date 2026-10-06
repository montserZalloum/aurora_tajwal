/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:20.
 * Pins spec.md §1.1/§2.7 and P8-RULINGS.md R-15/A-16. A real unique voucher clash
 * is injected as input data on plan 40 of 60; no mocking. P8-T05 owes the atomic post.
 * All rows are synthetic; the conflicting phase-5 advance is a subject, not an outcome.
 */
import { expect, it } from 'vitest'
import { createOpeningBalanceBatchService, createOpeningBalancePlanService, createOpeningBalancePostingService } from '../../../src/surfaces/migration/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import { createMigrationControlTotalService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, seedMigrationActors, tableCount, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

it('rolls back every opening write when a voucher clash fails plan 40 of 60', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const hireDate = world.planInputs.find((row) => row.kind === 'hire_date')
  if (!hireDate || hireDate.kind !== 'hire_date') throw new Error('synthetic hire-date rollback subject missing')
  const planInputs = world.planInputs.map((row) => row === hireDate ? { ...hireDate, hire_date: '2012-03-04' } : row)
  const clash = planInputs.find((row) => row.kind === 'advance_plan')
  if (!clash || clash.kind !== 'advance_plan') throw new Error('synthetic voucher-clash plan missing')
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة ذرية اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/atomic.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const remainder = planInputs.filter((row) => row !== clash)
  const ordered = [...remainder.slice(0, 39), clash, ...remainder.slice(39)]
  expect(ordered).toHaveLength(60)
  const plans = createOpeningBalancePlanService()
  const entered = []
  for (const input of ordered) entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
  const collision = world.subjects.find((row) => row.person.id === clash.person_id)
  if (!collision) throw new Error('synthetic voucher-clash person missing')
  const conflictingAdvance = await seedAdvanceFixture({ personId: collision.person.id, requestedAmount: '1.0000', approvedAmount: '1.0000', status: 'disbursed', voucherNo: clash.voucher_no, channel: 'bank' })

  const verified = await verifyPlans(entered, actors.verifierId)
  expect(verified).toHaveLength(60)
  await createMigrationControlTotalService().supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  const before = await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1 AND status = \'verified\'', [batch.id])
  expect(before).toBe(60)
  const ssPersonIds = planInputs.filter((row) => row.kind === 'ss_registered_wage').map((row) => row.person_id)
  const ssBefore = await ownerPool().query<{ id: string; ss_enrolled: boolean; ss_registered_wage: string | null; ss_number: string | null; ss_enrolled_from: string | null }>(
    'SELECT id, ss_enrolled, ss_registered_wage::text, ss_number, ss_enrolled_from::text FROM person WHERE id = ANY($1::text[]) ORDER BY id',
    [ssPersonIds],
  )
  await expectServiceError(
    () => createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId)),
    { status: 409, code: 'ValidationFailed', details: expect.objectContaining({ voucher_no: clash.voucher_no }) },
  )
  const [openingPlans, advances, balances, annualBalances, transfers, reviewItems, audits, ssAfter] = await Promise.all([
    tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1 AND status = \'posted\'', [batch.id]),
    tableCount('SELECT count(*) FROM advance WHERE opening_balance_plan_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)', [batch.id]),
    tableCount('SELECT count(*) FROM suspense_balance WHERE source_ref IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)', [batch.id]),
    tableCount('SELECT count(*) FROM leave_balance WHERE person_id = ANY($1::text[])', [planInputs.filter((row) => row.kind === 'leave_balance').map((row) => row.person_id)]),
    tableCount('SELECT count(*) FROM internal_transfer WHERE person_id = ANY($1::text[])', [planInputs.filter((row) => row.kind === 'in_flight_transfer').map((row) => row.person_id)]),
    tableCount("SELECT count(*) FROM review_queue_item WHERE person_id = ANY($1::text[]) AND period = '2026-09' AND kind IN ('advance_recovery', 'negative_net')", [planInputs.map((row) => row.person_id)]),
    tableCount('SELECT count(*) FROM audit_event WHERE reason_code_id = $1', [world.reasonCodeIds['MIG-OPENING-POST']]),
    ownerPool().query<{ id: string; ss_enrolled: boolean; ss_registered_wage: string | null; ss_number: string | null; ss_enrolled_from: string | null }>(
      'SELECT id, ss_enrolled, ss_registered_wage::text, ss_number, ss_enrolled_from::text FROM person WHERE id = ANY($1::text[]) ORDER BY id',
      [ssPersonIds],
    ),
  ])
  expect({ openingPlans, advances, balances, annualBalances, transfers, reviewItems, audits }).toEqual({ openingPlans: 0, advances: 0, balances: 0, annualBalances: 0, transfers: 0, reviewItems: 0, audits: 0 })
  expect(ssAfter.rows).toEqual(ssBefore.rows)
  const failedBatch = await ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])
  expect(failedBatch.rows[0]?.status).toBe('reconciled')
  const rolledBackHireDate = await ownerPool().query<{ hire_date: string }>('SELECT hire_date::text FROM person WHERE id = $1', [hireDate.person_id])
  expect(rolledBackHireDate.rows[0]?.hire_date).toBe(world.batchPlanSubjects.find((row) => row.person.id === hireDate.person_id)?.hireDate)

  // The first failure left the reconciled batch untouched. Repair its conflicting source
  // voucher, then prove the same batch is retryable and a duplicate post creates no extra rows.
  await ownerPool().query('UPDATE advance SET voucher_no = $2 WHERE id = $1', [conflictingAdvance.id, `${clash.voucher_no}-cleared`])
  const posting = createOpeningBalancePostingService()
  const retried = await posting.post(batch.id, migrationWriteContext(actors.posterId))
  expect(retried).toEqual({ batch_id: batch.id, posted_plan_count: 60 })
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1 AND status = \'posted\'', [batch.id])).toBe(60)
  expect(await tableCount('SELECT count(*) FROM advance WHERE opening_balance_plan_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)', [batch.id])).toBe(12)
  expect(await tableCount("SELECT count(*) FROM audit_event WHERE entity_type = 'opening_balance_batch' AND entity_id = $1 AND action = 'apply'", [batch.id])).toBe(1)

  const duplicate = await posting.post(batch.id, migrationWriteContext(actors.posterId))
  expect(duplicate).toEqual(retried)
  expect(await tableCount('SELECT count(*) FROM opening_balance_plan WHERE batch_id = $1 AND status = \'posted\'', [batch.id])).toBe(60)
  expect(await tableCount('SELECT count(*) FROM advance WHERE opening_balance_plan_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $1)', [batch.id])).toBe(12)
  expect(await tableCount("SELECT count(*) FROM audit_event WHERE entity_type = 'opening_balance_batch' AND entity_id = $1 AND action = 'apply'", [batch.id])).toBe(1)
})
