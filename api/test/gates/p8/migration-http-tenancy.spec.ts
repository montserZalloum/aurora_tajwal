/**
 * HTTP and tenant gate: docs/phases/phase-8-reporting-migration/spec.md §4; gate.md:11,18–22,38;
 * P8-RULINGS.md R-1/R-9/R-14/R-16 and A-6/A-10/A-15/A-20. Synthetic-only subjects.
 * P8-T05 owns opening-balance routes; P8-T11 owns report reads; P8-T12 owns override migration.
 */
import { expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { allowedPermissions } from '../../authz/matrix.js'
import {
  createMigrationControlTotalService,
  createOpeningBalanceBatchService,
  createOpeningBalanceExplanationService,
  createOpeningBalancePlanService,
  createOpeningBalancePostingService,
  createOpeningBalanceReconciliationService,
} from '../../../src/surfaces/migration/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, seedSecondLegalEntity } from '../../support/app.js'
import { fixtureId, seedReasonCode, seedUser } from '../../fixtures/p0/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  migrationReadContext,
  migrationWriteContext,
  openAndEnterMigrationBatch,
  seedMigrationActors,
  verifyPlans,
} from '../../fixtures/p8/migration-fixtures.js'
import { seedMigrationWorld } from '../../fixtures/p8/migration-world.js'

it('calls every spec §4 opening-balance route over HTTP and checks permission and reason gates', async () => {
  const world = await seedMigrationWorld()
  const app = await createTestApp()
  try {
    const noPermission = await app.asStaffWith([], { login: 'p8-http-no-opening-permission' })
    const denied = await noPermission.agent.post('/api/opening-balances/batches').send({
      as_of_date: '2026-09-01', label_ar: 'دفعة HTTP اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/http.xlsx',
    })

    const enterer = await app.asStaffWith(['payroll.opening_balance.manage', 'audit.override.migrate', 'reporting.report.run', 'rules.rule_set.fork', 'rules.rule.create'], { login: 'p8-http-enterer' })
    const verifier = await app.asStaffWith(['payroll.opening_balance.verify', 'audit.override.approve'], { login: 'p8-http-verifier' })
    const explainAndPost = await app.asStaffWith(['payroll.opening_balance.explain', 'payroll.opening_balance.post'], { login: 'p8-http-post-actor' })
    const opened = await enterer.agent.post('/api/opening-balances/batches').send({
      as_of_date: '2026-09-01', label_ar: 'دفعة HTTP اصطناعية', control_source: 'customer', customer_control_sheet_key: 'synthetic/http.xlsx',
    })
    const batchId = (opened.body?.id as string | undefined) ?? '00000000-0000-4000-8000-000000000001'
    const detail = await enterer.agent.get(`/api/opening-balances/batches/${batchId}`)

    const firstInput = world.planInputs[0]
    const secondInput = world.planInputs[1]
    if (!firstInput || !secondInput) throw new Error('synthetic HTTP plan subjects are missing')
    const createdPlan = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/plans`).send(firstInput)
    const planId = (createdPlan.body?.id as string | undefined) ?? '00000000-0000-4000-8000-000000000002'
    const edited = await enterer.agent.put(`/api/opening-balances/plans/${planId}`).send({ ...firstInput, source_ref: `${firstInput.source_ref}/http-edit` })
    const missingVerifyReason = await verifier.agent.post(`/api/opening-balances/plans/${planId}/verify`).send({ note: '' })
    const entererVerify = await enterer.agent.post(`/api/opening-balances/plans/${planId}/verify`).send({ note: 'Second synthetic reviewer checked this source row.' })
    const verified = await verifier.agent.post(`/api/opening-balances/plans/${planId}/verify`).send({ note: 'Second synthetic reviewer checked this source row.' })
    const voidSubject = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/plans`).send(secondInput)
    const voidId = (voidSubject.body?.id as string | undefined) ?? '00000000-0000-4000-8000-000000000003'
    const missingVoidReason = await enterer.agent.post(`/api/opening-balances/plans/${voidId}/void`).send({})
    const payrollVoidReasonId = await seedReasonCode({ domain: 'payroll', code: 'SYN-VOID-NOT-MIG' })
    const wrongDomainVoid = await enterer.agent.post(`/api/opening-balances/plans/${voidId}/void`).send({
      reason_code_id: payrollVoidReasonId, note: 'Synthetic void reason from the wrong domain.',
    })
    const voided = await enterer.agent.post(`/api/opening-balances/plans/${voidId}/void`).send({
      reason_code_id: world.reasonCodeIds['MIG-EXEMPT'], note: 'Synthetic row entered for the HTTP void route.',
    })
    const updateVoided = await enterer.agent.put(`/api/opening-balances/plans/${voidId}`).send(secondInput)

    const pasteSubject = world.subjects[30]
    if (!pasteSubject) throw new Error('synthetic paste person is missing')
    const paste = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/paste`).send({
      kind: 'hire_date',
      mapping: { A: { field: 'job_number', unit: 'identifier' }, B: { field: 'hire_date', unit: 'date' } },
      rows: [[pasteSubject.jobNumber, pasteSubject.hireDate]],
    })
    const diffId = (paste.body?.diff_id as string | undefined) ?? '00000000-0000-4000-8000-000000000004'
    const applied = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/paste/${diffId}/apply`).send({})

    const supplied = await enterer.agent.put(`/api/opening-balances/batches/${batchId}/control-totals`).send(world.controlTotals)
    const reconciled = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/reconcile`).send({})
    const unexplained = world.controlTotals.find((row) => row.key === 'advances_total')
    if (!unexplained) throw new Error('synthetic advances_total control is missing')
    const missingExplainReason = await explainAndPost.agent.post(`/api/opening-balances/batches/${batchId}/control-totals/${unexplained.key}/explain`).send({
      reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'], note: '',
    })
    const entererExplain = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/control-totals/${unexplained.key}/explain`).send({
      reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'], note: 'Synthetic HTTP control explanation.',
    })
    const explained = await explainAndPost.agent.post(`/api/opening-balances/batches/${batchId}/control-totals/${unexplained.key}/explain`).send({
      reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'], note: 'Synthetic HTTP control explanation.',
    })
    const missingPostReason = await explainAndPost.agent.post(`/api/opening-balances/batches/${batchId}/post`).send({})
    const blockedPost = await explainAndPost.agent.post(`/api/opening-balances/batches/${batchId}/post`).send({ reason: 'Synthetic HTTP post attempt.' })
    const reconciliationReport = await enterer.agent.get(`/api/reports/opening-balance-reconciliation/run?batch_id=${batchId}`)
    const batchReconciliation = await enterer.agent.get(`/api/opening-balances/batches/${batchId}/reconciliation`)
    const missingCloseReason = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/close`).send({})
    const closed = await enterer.agent.post(`/api/opening-balances/batches/${batchId}/close`).send({ reason: 'Close synthetic unposted batch.' })

    const migrationRow = world.overrideRegister[0]
    if (!migrationRow) throw new Error('synthetic override register row is missing')
    const noMigrationReason = await enterer.agent.post('/api/overrides/migrate').send({ rows: [migrationRow] })
    const migrated = await enterer.agent.post('/api/overrides/migrate').send({ rows: [migrationRow], reason: 'Import the synthetic standing register row.' })
    const migrationId = (migrated.body?.migration_id as string | undefined) ?? '00000000-0000-4000-8000-000000000005'
    const missingApprovalReason = await verifier.agent.post(`/api/overrides/migrate/${migrationId}/approve`).send({})
    const approval = await verifier.agent.post(`/api/overrides/migrate/${migrationId}/approve`).send({ reason: 'Independent synthetic second reviewer.' })

    expect(denied.status).toBe(403)
    expect(opened.status).toBe(201)
    expect(detail.status).toBe(200)
    expect(createdPlan.status).toBe(201)
    expect(edited.status).toBe(200)
    expect(missingVerifyReason.status).toBe(422)
    expect(entererVerify.status).toBe(403)
    expect(verified.status).toBe(200)
    expect(voidSubject.status).toBe(201)
    expect(missingVoidReason.status).toBe(422)
    expect(wrongDomainVoid.status).toBe(422)
    expect(voided.status).toBe(201)
    expect(updateVoided.status).toBe(409)
    expect(paste.status).toBe(201)
    expect(applied.status).toBe(201)
    expect(supplied.status).toBe(200)
    expect(reconciled.status).toBe(201)
    expect(missingExplainReason.status).toBe(422)
    expect(entererExplain.status).toBe(403)
    expect(explained.status).toBe(200)
    expect(missingPostReason.status).toBe(422)
    expect(blockedPost.status).toBe(409)
    expect(blockedPost.body.code).toBe('ReconciliationIncomplete')
    expect(reconciliationReport.status).toBe(200)
    expect(batchReconciliation.status).toBe(200)
    expect(missingCloseReason.status).toBe(422)
    expect([200, 201]).toContain(closed.status)
    expect(noMigrationReason.status).toBe(422)
    expect(migrated.status).toBe(201)
    expect(missingApprovalReason.status).toBe(422)
    expect(approval.status).toBe(200)
  } finally {
    await app.close()
  }
})

it('scopes financial-account, exceptions, reconciliation and override void reads and writes to the caller entity', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const second = await seedSecondLegalEntity()
  const app = await createTestApp()
  let secondOverrideId: string | null = null
  try {
    const entityA = await app.asStaff({ login: 'p8-tenancy-entity-a' })
    const entityAApprover = await app.asStaff({ login: 'p8-tenancy-entity-a-approver' })
    const entityB = await app.asStaffOf(second.id, { login: 'p8-tenancy-entity-b' })
    const posted = await openAndEnterMigrationBatch(world, actors)
    await verifyPlans(posted.plans, actors.verifierId)
    await createMigrationControlTotalService().supply(posted.batchId, world.controlTotals, migrationWriteContext(actors.entererId))
    await createOpeningBalanceReconciliationService().reconcile(posted.batchId, await migrationReadContext(actors.entererId))
    await createOpeningBalancePostingService().post(posted.batchId, migrationWriteContext(actors.posterId))

    const reasonCodeId = world.reasonCodeIds['MIG-UNEXPLAINED']
    const sourceRow = world.overrideRegister.find((row) => row.reason_code === 'MIG-UNEXPLAINED')
    if (!reasonCodeId || !sourceRow) throw new Error('synthetic MIG-UNEXPLAINED subject is missing')
    const overrides = createOverrideService()
    const aProposal = await overrides.propose({
      subjectRef: sourceRow.subject_ref, computedValue: sourceRow.computed_value, appliedValue: sourceRow.applied_value,
      moneyEffect: null, reasonCodeId, proposedBy: entityA.userAccountId,
    })
    await overrides.approve(aProposal.id, entityAApprover.userAccountId, 'Synthetic entity-A exception approval.')
    await overrides.apply(aProposal.id, entityAApprover.userAccountId)
    const bProposal = await overrides.propose({
      subjectRef: { ...sourceRow.subject_ref, person_id: `${sourceRow.person_id}-B` },
      computedValue: sourceRow.computed_value, appliedValue: sourceRow.applied_value, moneyEffect: null,
      reasonCodeId, proposedBy: entityA.userAccountId, legalEntityId: second.id,
    })
    secondOverrideId = bProposal.id
    await overrides.approve(bProposal.id, entityB.userAccountId, 'Synthetic entity-B exception approval.')
    await overrides.apply(bProposal.id, entityB.userAccountId)

    const financial = await entityB.agent.get(`/api/persons/${world.batchPlanSubjects[0]?.person.id}/financial-account`)
    expect(financial.status).toBe(404)
    const ledger = await entityA.agent.get('/api/reports/exceptions-ledger?unexplained=true')
    expect(ledger.status).toBe(200)
    expect(ledger.body.rows.some((row: Record<string, unknown>) => row.override_id === bProposal.id || row.actor_id === entityB.userAccountId)).toBe(false)
    const reconciliation = await entityB.agent.get(`/api/reports/opening-balance-reconciliation/run?batch_id=${posted.batchId}`)
    expect(reconciliation.status).toBe(404)
    const voidAttempt = await entityB.agent.post(`/api/overrides/${aProposal.id}/void`).send({
      reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'], note: 'Synthetic cross-entity void attempt.',
    })
    expect(voidAttempt.status).toBe(404)
    const leaveWrite = await entityB.agent.post('/api/leave-balances/opening').send({
      person_id: world.batchPlanSubjects[0]?.person.id,
      leave_type_id: world.planInputs.find((row) => row.kind === 'leave_balance')?.leave_type_id,
      as_of: '2026-09-01', opening_days: '1.00', contract_year_anchor: '2026-01-01', reason_code_id: null,
    })
    expect(leaveWrite.status).not.toBe(409)
  } finally {
    await app.close()
    if (secondOverrideId) {
      await ownerPool().query('DELETE FROM exception_ledger_entry WHERE override_id = $1', [secondOverrideId])
      await ownerPool().query('DELETE FROM "override" WHERE id = $1', [secondOverrideId])
    }
    await second.cleanup()
  }
})

it('requires internal_close and its recorded reason for a reconciled internal-source batch', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const batch = await createOpeningBalanceBatchService().open({
    as_of_date: '2026-09-01', label_ar: 'دفعة داخلية اصطناعية', control_source: 'internal',
    notes: 'Synthetic internal controls for permission regression.',
  }, migrationWriteContext(actors.entererId))
  const plans = createOpeningBalancePlanService()
  const entered = []
  for (const input of world.planInputs) entered.push(await plans.create(batch.id, input, migrationWriteContext(actors.entererId)))
  await verifyPlans(entered, actors.verifierId)
  const controls = world.controlTotals.map((row) => row.key === 'advances_total' ? { ...row, control_value: '3201.0000' } : row)
  await createMigrationControlTotalService().supply(batch.id, controls, migrationWriteContext(actors.entererId))
  await createOpeningBalanceReconciliationService().reconcile(batch.id, await migrationReadContext(actors.entererId))
  await createOpeningBalanceExplanationService().explain(batch.id, 'advances_total', {
    reason_code_id: world.reasonCodeIds['MIG-CONTROL-EXPLAINED'] ?? '', note: 'Synthetic internal control difference accepted for route guard test.',
  }, migrationWriteContext(actors.entererId))
  const app = await createTestApp()
  try {
    const noInternalClose = await app.asStaffWith(['payroll.opening_balance.post'], { login: 'p8-internal-close-denied' })
    const refused = await noInternalClose.agent.post(`/api/opening-balances/batches/${batch.id}/post`).send({ reason: 'Synthetic attempted internal post.' })
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('PermissionDenied')
    const internalCloser = await app.asStaffWith(['payroll.opening_balance.post', 'payroll.opening_balance.internal_close'], { login: 'p8-internal-close-authorized' })
    const missingReason = await internalCloser.agent.post(`/api/opening-balances/batches/${batch.id}/post`).send({})
    expect(missingReason.status).toBe(422)
    expect(missingReason.body.code).toBe('ReasonRequired')
    const allowed = await internalCloser.agent.post(`/api/opening-balances/batches/${batch.id}/post`).send({ reason: 'Synthetic internal control close approved by authorized user.' })
    expect(allowed.status).toBe(201)
    expect(allowed.body.posted_plan_count).toBe(60)
    const audit = await ownerPool().query<{ action: string; actor_id: string; reason: string | null; count: string }>(
      `SELECT action, actor_id, reason, count(*)::text AS count FROM audit_event
        WHERE reason_code_id = $1 AND action = 'apply' AND entity_type = 'opening_balance_plan'
          AND entity_id IN (SELECT id FROM opening_balance_plan WHERE batch_id = $2)
        GROUP BY action, actor_id, reason`,
      [world.reasonCodeIds['MIG-OPENING-POST'], batch.id],
    )
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]).toMatchObject({ action: 'apply', actor_id: internalCloser.userAccountId, reason: 'Synthetic internal control close approved by authorized user.', count: '60' })
  } finally {
    await app.close()
  }
})

it('uses the site actor scope for plan entry and requires entity-wide scope to post', async () => {
  const world = await seedMigrationWorld()
  const actors = await seedMigrationActors()
  const inScopeSubject = world.batchPlanSubjects[0]
  const planTemplate = world.planInputs[0]
  const withheldTemplate = world.planInputs.find((row) => row.kind === 'withheld_unvouchered')
  if (!inScopeSubject || !planTemplate || !withheldTemplate || withheldTemplate.kind !== 'withheld_unvouchered') {
    throw new Error('synthetic site-scope subjects are missing')
  }

  const outsideOrg = await seedOrgFixture({ n: 822 })
  const outsidePerson = await seedPersonFixture({ n: 9901, nationalId: null })
  const outsideContract = await seedContractFixture({
    n: 9901,
    personId: outsidePerson.id,
    siteId: outsideOrg.siteId,
    departmentId: outsideOrg.openDepartmentId,
    jobTitleId: inScopeSubject.contract.jobTitleId,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '480.0000',
    isPrimary: true,
  })
  const entered = await openAndEnterMigrationBatch(world, actors)
  const inSiteSubjects = world.batchPlanSubjects.filter((subject) => subject.contract.siteId === inScopeSubject.contract.siteId)
  const inSitePersonIds = new Set(inSiteSubjects.map((subject) => subject.person.id))
  const inSitePlanSubject = inSiteSubjects.find((subject) =>
    !world.planInputs.some((row) => row.kind === 'withheld_unvouchered' && row.person_id === subject.person.id),
  )
  if (!inSitePlanSubject) throw new Error('synthetic in-site person without a withheld plan is missing')
  const siteAccount = await seedUser({
    id: fixtureId('P8SCOPEACCOUNT', 1),
    login: 'p8-site-scoped-payroll-accountant',
    realm: 'staff',
    roles: [{ code: 'payroll_accountant', permissions: [...allowedPermissions('payroll_accountant')] }],
    scopes: [{ kind: 'site', ref: inScopeSubject.contract.siteId }],
  })
  const app = await createTestApp()
  try {
    const siteActor = await app.as(siteAccount.id)
    const batchList = await siteActor.get('/api/opening-balances/batches')
    const batchDetail = await siteActor.get(`/api/opening-balances/batches/${entered.batchId}`)
    expect(batchList.status).toBe(200)
    expect(batchList.body.rows.some((row: Record<string, unknown>) => row.id === entered.batchId)).toBe(true)
    expect(batchDetail.status).toBe(200)
    expect(batchDetail.body.plans.every((row: Record<string, unknown>) => inSitePersonIds.has(row.person_id as string))).toBe(true)
    expect(batchDetail.body.plans).toHaveLength(entered.plans.filter((row) => inSitePersonIds.has(row.person_id)).length)
    expect(batchDetail.body.control_totals).toEqual([])
    const controlTotals = await siteActor.get(`/api/opening-balances/batches/${entered.batchId}/control-totals`)
    const reconciliation = await siteActor.get(`/api/opening-balances/batches/${entered.batchId}/reconciliation`)
    expect(controlTotals.status).toBe(403)
    expect(reconciliation.status).toBe(403)

    const inScopePlan = await siteActor.post(`/api/opening-balances/batches/${entered.batchId}/plans`).send({
      ...withheldTemplate,
      person_id: inSitePlanSubject.person.id,
      employment_contract_id: inSitePlanSubject.contract.id,
      source_ref: 'SYNTHETIC/site-scope/in-site-person',
    })
    expect(inScopePlan.status).toBe(201)

    const outOfScopePlan = await siteActor.post(`/api/opening-balances/batches/${entered.batchId}/plans`).send({
      ...planTemplate,
      person_id: outsidePerson.id,
      employment_contract_id: outsideContract.id,
      source_ref: 'SYNTHETIC/site-scope/out-of-site-person',
    })
    expect(outOfScopePlan.status).toBe(404)

    const post = await siteActor.post(`/api/opening-balances/batches/${entered.batchId}/post`).send({
      reason: 'Synthetic site-scoped actor cannot post an entity-wide batch.',
    })
    expect(post.status).toBe(403)
    expect(post.body.code).toBe('PermissionDenied')
  } finally {
    await app.close()
  }
})
