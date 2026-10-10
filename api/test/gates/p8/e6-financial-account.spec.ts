/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:38 (E-6 after E-9 post).
 * Pins spec.md §8, P8-RULINGS.md A-9 and R-6. The posted BR-12 person must expose outstanding
 * advance 666.6667 and held suspense 568.33. P8-T05 arranges the posted outcome; P8-T05b owns
 * the service and GET-route read. The subject batch is synthetic.
 */
import { expect, it } from 'vitest'
import { Dec } from '@tajwal/contracts'
import { createFinancialAccountMigrationService, createMigrationControlTotalService, createOpeningBalancePostingService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import { createTestApp, seedSecondLegalEntity } from '../../support/app.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { migrationReadContext, migrationWriteContext, openAndEnterMigrationBatch, seedMigrationActors, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'
import { ownerPool } from '../../setup.js'

it('E-6 reads the posted opening advance and held suspense from the financial-account route model', async () => {
  const world = await seedMigrationWorld()
  const holdReasonId = world.reasonCodeIds['MIG-HOLD']
  if (!holdReasonId) throw new Error('synthetic MIG-HOLD reason code missing')
  await ownerPool().query(
    'UPDATE reason_code SET name_ar = $2 WHERE id = $1',
    [holdReasonId, 'تعليق صرف قائم وقت القطع'],
  )
  const actors = await seedMigrationActors()
  const subject = world.batchPlanSubjects[0]
  if (!subject) throw new Error('synthetic financial-account subject missing')
  const app = await createTestApp()
  let foreignEntity: Awaited<ReturnType<typeof seedSecondLegalEntity>> | undefined
  try {
    const staff = await app.asStaff({ login: 'p8-e6-financial-account' })
    const entered = await openAndEnterMigrationBatch(world, actors)
    await verifyPlans(entered.plans, actors.verifierId)
    await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
    await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
    await createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(staff.userAccountId))

    const account = await createFinancialAccountMigrationService().read(subject.person.id, await migrationReadContext(staff.userAccountId))
    expect(account.advances.totals.outstanding_balance).toBe('666.6667')
    const migratedAdvance = account.advances.rows.find((row) => row.person_id === subject.person.id)
    expect(migratedAdvance).toMatchObject({
      approved_amount: '1000.0000',
      installment_count: 3,
      posted_installment_count: 1,
      outstanding_balance: '666.6667',
      closed_at: null,
    })
    expect(account.advances.totals.approved_amount).toBe('1000.0000') // the person's own disbursed advances — E-6 is one person's account
    expect(new Dec(account.suspense.balance).toFixed(2)).toBe('568.33')
    expect(account.suspense.held).toBe(true)
    expect(account.suspense.reason_name_ar).toBe('تعليق صرف قائم وقت القطع')

    const response = await staff.agent.get(`/api/persons/${subject.person.id}/financial-account`)
    expect(response.status).toBe(200)
    expect(response.body.advances.totals.outstanding_balance).toBe('666.6667')
    expect(response.body.advances.rows.find((row: { person_id: string }) => row.person_id === subject.person.id)).toMatchObject({
      installment_count: 3,
      posted_installment_count: 1,
      outstanding_balance: '666.6667',
      closed_at: null,
    })
    expect(response.body.advances.totals.approved_amount).toBe('1000.0000')
    expect(new Dec(response.body.suspense.balance).toFixed(2)).toBe('568.33')
    expect(response.body.suspense.reason_name_ar).toBe('تعليق صرف قائم وقت القطع')

    const siteReader = await seedUser({
      id: fixtureId('P8E6SITEREADER', 1),
      login: 'p8-e6-site-reader',
      realm: 'staff',
      roles: [{
        code: 'payroll_accountant',
        permissions: [...allowedPermissions('payroll_accountant'), 'identity.person.read'],
      }],
      scopes: [{ kind: 'site', ref: subject.contract.siteId }],
    })
    const siteScoped = await app.as(siteReader.id)
    const siteResponse = await siteScoped.get(`/api/persons/${subject.person.id}/financial-account`)
    expect(siteResponse.status).toBe(200)
    expect(siteResponse.body.person_id).toBe(subject.person.id)
    expect(siteResponse.body.advances.totals.outstanding_balance).toBe('666.6667')

    foreignEntity = await seedSecondLegalEntity()
    await ownerPool().query(
      `INSERT INTO reason_code (id, legal_entity_id, domain, name_ar)
       VALUES ($1, $2, 'migration', 'سبب من كيان آخر')`,
      [fixtureId('P8E6FOREIGNRC', 1), foreignEntity.id],
    )
    await ownerPool().query(
      `INSERT INTO suspense_balance
         (id, legal_entity_id, person_id, amount, opened_at, reason, source, source_ref, reason_code_id)
       VALUES ($1, default_legal_entity_id(), $2, '1.00', TIMESTAMPTZ '2026-09-01 01:00:00+00',
               'سبب من كيان آخر', 'opening_held', 't18-d2-foreign-reason', $3)`,
      [fixtureId('P8E6FOREIGNSB', 1), subject.person.id, fixtureId('P8E6FOREIGNRC', 1)],
    )
    const scopedReasonResponse = await staff.agent.get(`/api/persons/${subject.person.id}/financial-account`)
    expect(scopedReasonResponse.status).toBe(200)
    expect(scopedReasonResponse.body.suspense.reason_name_ar).toBeNull()
  } finally {
    await app.close()
    await foreignEntity?.cleanup()
  }
})
