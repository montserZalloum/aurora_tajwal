import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAccountingPeriodService } from '../../../src/money/payroll/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedPayrollRuleLayer, seedAccountingPeriodFixture, seedPayrollRunFixture } from '../../fixtures/p5/index.js'
import { seedClientRepActor, seedStationActor } from '../../fixtures/p6/index.js'
import { seedChainFixture } from '../../fixtures/p6/chains.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('P7 · close-state notices use client-chain roles and keep policy fallback', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('notifies client stations; without a client chain, notifies the close-policy roles', async () => {
    await seedPayrollRuleLayer()

    const routedOrg = await seedOrgFixture({ n: 65701 })
    await seedChainFixture({
      n: 65701,
      scopeKind: 'client',
      scopeRef: routedOrg.clientId,
      clientApprovalEnabled: true,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    await seedChainFixture({
      n: 65702,
      scopeKind: 'department',
      scopeRef: routedOrg.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'hr' },
      ],
    })
    const clientSupervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'client', ref: routedOrg.clientId }],
      login: 'p2-close-client-chain-preparer',
    })
    const externalRep = await seedClientRepActor(app, {
      n: 65701,
      clientId: routedOrg.clientId,
      login: 'p2-close-client-chain-rep',
    })
    const departmentHr = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: routedOrg.openDepartmentId }],
      login: 'p2-close-department-chain-hr',
    })
    const routedPeriod = await seedAccountingPeriodFixture({ departmentId: routedOrg.openDepartmentId, yearMonth: '2026-09' })
    const routedRun = await seedPayrollRunFixture({ accountingPeriodId: routedPeriod.id, versionKind: 'payment', status: 'completed' })
    const routedActor = await app.asStaff()
    await freezePaymentRunForTest(routedRun.id, {
      actorId: routedActor.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p2-close-client-chain-freeze',
      legalEntityId: routedOrg.legalEntityId,
    })
    await createAccountingPeriodService().proposeClose(routedPeriod.id, { reason_code_id: null, note: null }, {
      actorId: routedActor.userAccountId,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p2-close-client-chain-notification',
      legalEntityId: routedOrg.legalEntityId,
    })
    const { rows: clientRecipients } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification
        WHERE kind = 'close_state_change' AND entity_id = $1
        ORDER BY recipient_user_id`,
      [routedPeriod.id],
    )
    expect(clientRecipients.map((row) => row.recipient_user_id)).toEqual(
      [clientSupervisor.userAccountId, externalRep.userAccountId].toSorted(),
    )
    expect(clientRecipients.map((row) => row.recipient_user_id)).not.toContain(departmentHr.userAccountId)

    const fallbackOrg = await seedOrgFixture({ n: 65703 })
    await seedChainFixture({
      n: 65703,
      scopeKind: 'department',
      scopeRef: fallbackOrg.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_manager' },
        { sequence: 2, stationKind: 'custom', roleCode: 'project_manager' },
      ],
    })
    const proposer = await seedUser({
      login: 'p2-close-policy-fallback-proposer',
      realm: 'staff',
      roles: [{ code: 'payroll_accountant', permissions: [] }],
      scopes: [{ kind: 'department', ref: fallbackOrg.openDepartmentId }],
    })
    const approver = await seedUser({
      login: 'p2-close-policy-fallback-approver',
      realm: 'staff',
      roles: [{ code: 'hr', permissions: [] }],
      scopes: [{ kind: 'department', ref: fallbackOrg.openDepartmentId }],
    })
    const proposerRoleId = proposer.roleIds[0]
    const approverRoleId = approver.roleIds[0]
    if (!proposerRoleId || !approverRoleId) throw new Error('P7 fallback policy roles were not seeded')
    await ownerPool().query(
      `INSERT INTO close_policy
         (id, legal_entity_id, department_id, proposer_role_id, approver_role_id,
          target_day_of_month, alert_days_before, valid_from)
       VALUES ($1, $2, $3, $4, $5, 5, 2, '2020-01-01')`,
      ['P2CLOSEFALLBACKPOLICY000001', fallbackOrg.legalEntityId, fallbackOrg.openDepartmentId, proposerRoleId, approverRoleId],
    )
    const fallbackPeriod = await seedAccountingPeriodFixture({ departmentId: fallbackOrg.openDepartmentId, yearMonth: '2026-09' })
    const fallbackRun = await seedPayrollRunFixture({ accountingPeriodId: fallbackPeriod.id, versionKind: 'payment', status: 'completed' })
    await freezePaymentRunForTest(fallbackRun.id, {
      actorId: proposer.id,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p2-close-policy-fallback-freeze',
      legalEntityId: fallbackOrg.legalEntityId,
    })
    await createAccountingPeriodService().proposeClose(fallbackPeriod.id, { reason_code_id: null, note: null }, {
      actorId: proposer.id,
      actorRole: 'payroll_accountant',
      realm: 'staff',
      requestId: 'p2-close-policy-fallback-notification',
      legalEntityId: fallbackOrg.legalEntityId,
    })
    const { rows: fallbackRecipients } = await ownerPool().query<{ recipient_user_id: string }>(
      `SELECT recipient_user_id FROM notification
        WHERE kind = 'close_state_change' AND entity_id = $1
        ORDER BY recipient_user_id`,
      [fallbackPeriod.id],
    )
    expect(fallbackRecipients.map((row) => row.recipient_user_id)).toEqual([proposer.id, approver.id].toSorted())
  })
})
