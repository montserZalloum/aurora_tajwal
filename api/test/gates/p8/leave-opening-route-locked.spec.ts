/**
 * Gate row: docs/phases/phase-8-reporting-migration/gate.md:38; P8-RULINGS.md A-9/R-14.
 * After an entity has a posted opening batch, POST /leave-balances/opening returns 409
 * OpeningBatchPosted. No golden money. P8-T05 owns the lock and route integration.
 * Opening batch and annual leave plan are synthetic subjects/outcomes made by the seam.
 */
import { expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { createMigrationControlTotalService, createOpeningBalancePostingService, createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { createTestApp } from '../../support/app.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { openAndEnterMigrationBatch, migrationReadContext, migrationWriteContext, seedMigrationActors, verifyPlans } from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('locks the phase-5 leave opening route once a legal entity posts its opening batch', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const app = await createTestApp()
  try {
    const staff = await app.asStaff({ login: 'p8-leave-opening-locked' })
    const beforePerson = world.subjects[30]
    const annual = world.planInputs.find((row) => row.kind === 'leave_balance')
    if (!beforePerson || !annual || annual.kind !== 'leave_balance') throw new Error('synthetic annual route subjects are missing')
    const before = await staff.agent.post('/api/leave-balances/opening').send({
      person_id: beforePerson.person.id,
      leave_type_id: annual.leave_type_id,
      as_of: '2026-09-01',
      opening_days: '1.00',
      contract_year_anchor: annual.contract_year_anchor,
      reason_code_id: null,
    })
    expect(before.status).not.toBe(409)
    const entered = await openAndEnterMigrationBatch(world, actors)
    await verifyPlans(entered.plans, actors.verifierId)
    await createMigrationControlTotalService().supply(entered.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
    await createOpeningBalanceReconciliationService().reconcile(entered.batchId, await migrationReadContext(actors.entererId))
    await createOpeningBalancePostingService().post(entered.batchId, migrationWriteContext(staff.userAccountId))
    const response = await staff.agent.post('/api/leave-balances/opening').send({
      person_id: annual.person_id,
      leave_type_id: annual.leave_type_id,
      as_of: '2026-09-01',
      opening_days: annual.days,
      contract_year_anchor: annual.contract_year_anchor,
      reason_code_id: null,
    })
    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ code: 'OpeningBatchPosted' })

    const subject = world.subjects.find((row) => row.person.id === annual.person_id)
    if (!subject) throw new Error('synthetic site-scoped leave subject is missing')
    const siteAccount = await seedUser({
      id: fixtureId('P8LEAVESITEREADER', 1),
      login: 'p8-leave-opening-site-reader',
      realm: 'staff',
      roles: [{ code: 'payroll_accountant', permissions: [...allowedPermissions('payroll_accountant'), 'payroll.leave.opening_balance'] }],
      scopes: [{ kind: 'site', ref: subject.contract.siteId }],
    })
    const siteActor = await app.as(siteAccount.id)
    const siteResponse = await siteActor.post('/api/leave-balances/opening').send({
      person_id: annual.person_id,
      leave_type_id: annual.leave_type_id,
      as_of: '2026-09-01',
      opening_days: annual.days,
      contract_year_anchor: annual.contract_year_anchor,
      reason_code_id: null,
    })
    expect(siteResponse.status).toBe(409)
    expect(siteResponse.body).toMatchObject({ code: 'OpeningBatchPosted' })
  } finally {
    await app.close()
  }
})
