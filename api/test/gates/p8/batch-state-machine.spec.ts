/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:11 and :38.
 * Pins spec.md §1.1 and P8-RULINGS.md A-6/A-15: open → entering → reconciling →
 * reconciled → posted; PUT/update after verified resets verification and totals to pending,
 * posted plans/batches reject update with 409, and a write after reconcile invalidates totals.
 * Owed by P8-T05; all data are synthetic.
 */
import { expect, it } from 'vitest'
import { createMigrationControlTotalService, createOpeningBalanceBatchService, createOpeningBalanceExplanationService, createOpeningBalancePlanService, createOpeningBalancePostingService, createOpeningBalanceReconciliationService, createOpeningBalanceVerificationService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationReadContext, migrationWriteContext, seedMigrationActors, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

it('enforces batch states and resets verification and reconciliation after writes', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batchService = createOpeningBalanceBatchService()
  const batch = await batchService.open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة آلة الحالات اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/state.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  expect(batch.status).toBe('open')
  const readContext = await migrationReadContext(actors.entererId)
  await expectServiceError(
    () => createOpeningBalanceReconciliationService().reconcile(batch.id, readContext),
    { status: 422, code: 'ValidationFailed' },
  )
  const plans = createOpeningBalancePlanService()
  const entered = [] as Awaited<ReturnType<typeof plans.create>>[]
  for (const input of world.planInputs) entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
  const firstHireInput = world.planInputs.find((row) => row.kind === 'hire_date')
  const secondHireInput = world.planInputs.find((row) => row.kind === 'hire_date' && row.person_id !== firstHireInput?.person_id)
  const secondHirePlan = entered.find((row) => row.kind === 'hire_date' && row.person_id === secondHireInput?.person_id)
  const firstHireSubject = world.subjects.find((row) => row.person.id === firstHireInput?.person_id)
  if (!firstHireInput || firstHireInput.kind !== 'hire_date' || !secondHireInput || secondHireInput.kind !== 'hire_date' || !secondHirePlan || !firstHireSubject) {
    throw new Error('synthetic A-16 hire-date plans are missing')
  }
  await expectServiceError(
    () => plans.update(secondHirePlan.id, {
      ...secondHireInput,
      person_id: firstHireInput.person_id,
      employment_contract_id: firstHireSubject.contract.id,
      source_ref: `${secondHireInput.source_ref}/update-a16-clash`,
    }, migrationWriteContext(actors.entererId)),
    { status: 409, code: 'ValidationFailed' },
  )
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])).resolves.toMatchObject({ rows: [{ status: 'entering' }] })
  const verifiedRows = await verifyPlans(entered, actors.verifierId)
  expect(verifiedRows).toHaveLength(60)
  expect(verifiedRows.every((row) => row.status === 'verified')).toBe(true)
  const first = world.planInputs[0]
  const plan = entered[0]
  if (!first || !plan) throw new Error('synthetic state-machine plan missing')
  const changed = await plans.update(plan.id, { ...first, source_ref: `${first.source_ref}/corrected-cell` }, migrationWriteContext(actors.entererId))
  expect(changed.status).toBe('entered')
  expect(changed.verified_by).toBeNull()
  const verifiedChanged = await createOpeningBalanceVerificationService().verify(
    changed.id,
    { note: 'Only the corrected synthetic source row is re-verified.' },
    migrationWriteContext(actors.verifierId),
  )
  expect(verifiedChanged.status).toBe('verified')
  const controlTotals = createMigrationControlTotalService()
  const oneMismatch = world.controlTotals.map((row) => row.key === 'advances_total' ? { ...row, control_value: '3201.0000' } : row)
  await controlTotals.supply(batch.id, oneMismatch, migrationWriteContext(actors.entererId))
  const totals = createOpeningBalanceReconciliationService()
  const reconciled = await totals.reconcile(batch.id, await migrationReadContext(actors.entererId))
  expect(reconciled).toHaveLength(11)
  expect(reconciled.filter((row) => row.status === 'mismatch')).toMatchObject([
    { key: 'advances_total', difference: '-1.0000' },
  ])
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])).resolves.toMatchObject({ rows: [{ status: 'reconciling' }] })
  const explained = await createOpeningBalanceExplanationService().explain(
    batch.id,
    'advances_total',
    { reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'] ?? '', note: 'Synthetic state-machine mismatch accepted with evidence.' },
    migrationWriteContext(actors.entererId),
  )
  expect(explained.status).toBe('explained')
  const accepted = await totals.reconcile(batch.id, await migrationReadContext(actors.entererId))
  expect(accepted).toHaveLength(11)
  expect(accepted.find((row) => row.key === 'advances_total')?.status).toBe('explained')
  expect((await controlTotals.list(batch.id, await migrationReadContext(actors.entererId)))).toHaveLength(11)
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])).resolves.toMatchObject({ rows: [{ status: 'reconciled' }] })
  const changedAfterReconcile = await plans.update(changed.id, { ...first, source_ref: `${first.source_ref}/edited-after-reconcile` }, migrationWriteContext(actors.entererId))
  expect(changedAfterReconcile.status).toBe('entered')
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])).resolves.toMatchObject({ rows: [{ status: 'entering' }] })
  const totalsAfterWrite = await controlTotals.list(batch.id, await migrationReadContext(actors.entererId))
  expect(totalsAfterWrite).toHaveLength(11)
  expect(totalsAfterWrite.every((row) => row.status === 'pending')).toBe(true)
  await controlTotals.supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  const beforeReverification = await totals.reconcile(batch.id, await migrationReadContext(actors.entererId))
  expect(beforeReverification.find((row) => row.key === 'hire_date_verified_count')?.status).toBe('mismatch')
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id]))
    .resolves.toMatchObject({ rows: [{ status: 'reconciling' }] })
  const reverified = await createOpeningBalanceVerificationService().verify(
    changedAfterReconcile.id,
    { note: 'Only the edited source cell is re-verified after reconciliation reset.' },
    migrationWriteContext(actors.verifierId),
  )
  expect(reverified.status).toBe('verified')
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id]))
    .resolves.toMatchObject({ rows: [{ status: 'entering' }] })
  const totalsAfterVerification = await controlTotals.list(batch.id, await migrationReadContext(actors.entererId))
  expect(totalsAfterVerification.every((row) => row.status === 'pending')).toBe(true)
  await controlTotals.supply(batch.id, world.controlTotals, migrationWriteContext(actors.entererId))
  await totals.reconcile(batch.id, await migrationReadContext(actors.entererId))
  await createOpeningBalancePostingService().post(batch.id, migrationWriteContext(actors.posterId))
  await expect(ownerPool().query<{ status: string }>('SELECT status FROM opening_balance_batch WHERE id = $1', [batch.id])).resolves.toMatchObject({ rows: [{ status: 'posted' }] })
  await expectServiceError(
    () => plans.update(plan.id, first, migrationWriteContext(actors.entererId)),
    { status: 409, code: 'OpeningBatchPosted' },
  )
  await expectServiceError(
    () => batchService.close(batch.id, { reason: 'Synthetic final close attempt.' }, migrationWriteContext(actors.posterId)),
    { status: 409, code: 'OpeningBatchPosted' },
  )
  await expectServiceError(
    () => batchService.open(
      { as_of_date: '2026-09-01', label_ar: 'دفعة ثانية بعد الترحيل', control_source: 'customer', customer_control_sheet_key: 'synthetic/second-posted-batch.xlsx' },
      migrationWriteContext(actors.entererId),
    ),
    { status: 409, code: 'OpeningBatchPosted' },
  )
})
