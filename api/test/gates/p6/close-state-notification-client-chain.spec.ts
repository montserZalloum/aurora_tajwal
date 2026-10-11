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

// PD-720: the close-state notice goes to the station roles of the department's EFFECTIVE chain
// (its own, else its site's, else its client's), within department scope. A role that appears only
// on the client chain (the external rep) is not notified once a department override replaces it.

type Org = Awaited<ReturnType<typeof seedOrgFixture>>

/** Proposes the department's close for 2026-09 and returns the recipients of its close_state_change notices. */
async function proposeAndListRecipients(org: Org, actorId: string, requestId: string): Promise<string[]> {
  const period = await seedAccountingPeriodFixture({ departmentId: org.openDepartmentId, yearMonth: '2026-09' })
  const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'payment', status: 'completed' })
  await freezePaymentRunForTest(run.id, {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff',
    requestId: `${requestId}-freeze`,
    legalEntityId: org.legalEntityId,
  })
  await createAccountingPeriodService().proposeClose(period.id, { reason_code_id: null, note: null }, {
    actorId,
    actorRole: 'payroll_accountant',
    realm: 'staff',
    requestId,
    legalEntityId: org.legalEntityId,
  })
  const { rows } = await ownerPool().query<{ recipient_user_id: string }>(
    `SELECT recipient_user_id FROM notification
      WHERE kind = 'close_state_change' AND entity_id = $1
      ORDER BY recipient_user_id`,
    [period.id],
  )
  return rows.map((row) => row.recipient_user_id)
}

describe('P7 · close-state notices follow the effective chain (PD-720)', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('a department override notifies its own station roles within department scope, not the client chain\'s client rep', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 65701 })
    await seedChainFixture({
      n: 65701,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    // The override replaces the client chain completely: its own roles, count and order.
    await seedChainFixture({
      n: 65702,
      scopeKind: 'department',
      scopeRef: org.openDepartmentId,
      clientApprovalEnabled: false,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'hr' },
      ],
    })
    const clientSupervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'client', ref: org.clientId }],
      login: 'p2-close-client-chain-preparer',
    })
    const externalRep = await seedClientRepActor(app, {
      n: 65701,
      clientId: org.clientId,
      login: 'p2-close-client-chain-rep',
    })
    const departmentHr = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
      login: 'p2-close-department-chain-hr',
    })
    const actor = await app.asStaff()

    const recipients = await proposeAndListRecipients(org, actor.userAccountId, 'p2-close-override-notification')
    expect(recipients).toEqual([clientSupervisor.userAccountId, departmentHr.userAccountId].toSorted())
    expect(recipients).not.toContain(externalRep.userAccountId)
  })

  it('a department with only a client chain notifies that chain\'s station roles, including the client rep', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 65711 })
    await seedChainFixture({
      n: 65711,
      scopeKind: 'client',
      scopeRef: org.clientId,
      clientApprovalEnabled: true,
      validFrom: '2020-01-01',
      stations: [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'client_rep', roleCode: 'external_client_rep' },
      ],
    })
    const clientSupervisor = await seedStationActor(app, {
      roleCode: 'site_supervisor',
      scopes: [{ kind: 'client', ref: org.clientId }],
      login: 'p2-close-inherited-chain-preparer',
    })
    const externalRep = await seedClientRepActor(app, {
      n: 65711,
      clientId: org.clientId,
      login: 'p2-close-inherited-chain-rep',
    })
    const actor = await app.asStaff()

    const recipients = await proposeAndListRecipients(org, actor.userAccountId, 'p2-close-inherited-notification')
    expect(recipients).toEqual([clientSupervisor.userAccountId, externalRep.userAccountId].toSorted())
  })

  it('with no chain at any level, notifies the close-policy roles', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture({ n: 65721 })
    const proposer = await seedUser({
      login: 'p2-close-policy-fallback-proposer',
      realm: 'staff',
      roles: [{ code: 'payroll_accountant', permissions: [] }],
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const approver = await seedUser({
      login: 'p2-close-policy-fallback-approver',
      realm: 'staff',
      roles: [{ code: 'hr', permissions: [] }],
      scopes: [{ kind: 'department', ref: org.openDepartmentId }],
    })
    const proposerRoleId = proposer.roleIds[0]
    const approverRoleId = approver.roleIds[0]
    if (!proposerRoleId || !approverRoleId) throw new Error('P7 fallback policy roles were not seeded')
    await ownerPool().query(
      `INSERT INTO close_policy
         (id, legal_entity_id, department_id, proposer_role_id, approver_role_id,
          target_day_of_month, alert_days_before, valid_from)
       VALUES ($1, $2, $3, $4, $5, 5, 2, '2020-01-01')`,
      ['P2CLOSEFALLBACKPOLICY000001', org.legalEntityId, org.openDepartmentId, proposerRoleId, approverRoleId],
    )

    const recipients = await proposeAndListRecipients(org, proposer.id, 'p2-close-policy-fallback-notification')
    expect(recipients).toEqual([proposer.id, approver.id].toSorted())
  })
})
