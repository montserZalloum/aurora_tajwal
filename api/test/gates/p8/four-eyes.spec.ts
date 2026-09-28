/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:20.
 * Pins spec.md §1.1, §2.7, P8-RULINGS.md A-5, and contracts/errors.ts SameActor.
 * No golden money value. P8-T05 owes the verification state transition. Synthetic fixture only.
 */
import { expect, it } from 'vitest'
import { createOpeningBalanceBatchService, createOpeningBalancePlanService, createOpeningBalanceVerificationService } from '../../../src/surfaces/migration/index.js'
import { expectServiceError, migrationWriteContext, seedMigrationActors } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('rejects verification by the enterer with 409 SameActor', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batch = await createOpeningBalanceBatchService().open(
    { as_of_date: '2026-09-01', label_ar: 'دفعة اختبار اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/four-eyes.xlsx' },
    migrationWriteContext(actors.entererId),
  )
  const input = world.planInputs[0]
  if (!input) throw new Error('synthetic hire-date plan missing')
  const plan = await createOpeningBalancePlanService().create(batch.id, input, migrationWriteContext(actors.entererId))
  await expectServiceError(
    () => createOpeningBalanceVerificationService().verify(plan.id, { note: 'Independent synthetic source check.' }, migrationWriteContext(actors.entererId)),
    { status: 409, code: 'SameActor' },
  )
  const verified = await createOpeningBalanceVerificationService().verify(plan.id, { note: 'Independent synthetic source check.' }, migrationWriteContext(actors.verifierId))
  expect(verified.status).toBe('verified')
  expect(verified.verified_by).toBe(actors.verifierId)
  expect(verified.entered_by).not.toBe(verified.verified_by)
  // W3-11 — the read names the actors, so no screen ever prints a raw ULID.
  const rereadBatch = await createOpeningBalanceBatchService().get(batch.id, migrationWriteContext(actors.entererId).scopeContext)
  expect(rereadBatch.batch.opened_by_display_name).toBe('p8-migration-enterer')
  const rereadPlan = await createOpeningBalancePlanService().get(plan.id, migrationWriteContext(actors.verifierId).scopeContext)
  expect(rereadPlan.entered_by_display_name).toBe('p8-migration-enterer')
  expect(rereadPlan.verified_by_display_name).toBe('p8-migration-verifier')
})
