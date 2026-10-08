import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('client-rep station staffing advisories', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('reports missing eligible holders in sheet and chain reads while sign and forward remain allowed', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-30'], { clientFinal: true })
    const chain = await configureRoutingChain(world, 2, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head' },
      { sequence: 3, stationKind: 'client_rep', roleCode: 'external_client_rep' },
    ])
    const middle = chain.stations[1]!
    const clientStation = chain.stations[2]!
    const sheet = world.sheets[0]!
    const externalClient = await seedOrgFixture({ n: 2 })
    const chainReader = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
      permissions: ['workflow.approval_chain.read'],
    })
    const forwarder = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.read'],
    })
    const linkRows = await ownerPool().query<{
      user_account_id: string
      client_id: string
      contact_email: string
      sponsor_contact: string
      verified_at: Date | null
      reverify_due_at: Date | null
      reverify_interval_days: number
      invited_by: string
      invited_at: Date
    }>(
      `SELECT user_account_id, client_id, contact_email, sponsor_contact, verified_at,
              reverify_due_at, reverify_interval_days, invited_by, invited_at
         FROM external_user_link WHERE user_account_id = $1`,
      [world.approver.userAccountId],
    )
    const link = linkRows.rows[0]!

    const chainFlags = async () => {
      const response = await chainReader.agent.get(
        `/api/approval-chains?scope_kind=client&scope_ref=${world.org.clientId}`,
      )
      expect(response.status, response.text).toBe(200)
      return response.body.rows.find((row: { id: string }) => row.id === chain.chainId)
        ?.unstaffed_client_station_ids as string[] | undefined
    }
    const sheetFlags = async () => {
      const response = await world.preparer.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
      expect(response.status, response.text).toBe(200)
      return response.body.unstaffed_client_station_ids as string[] | undefined
    }
    const expectFlagged = async () => {
      expect.soft(await sheetFlags()).toEqual(expect.arrayContaining([clientStation.id]))
      expect.soft(await chainFlags()).toEqual(expect.arrayContaining([clientStation.id]))
    }

    // (a) The role has no live holder.
    await ownerPool().query(
      'UPDATE user_role SET withdrawn_at = now() WHERE user_account_id = $1 AND role_id = $2',
      [world.approver.userAccountId, clientStation.roleId],
    )
    await expectFlagged()
    await ownerPool().query(
      'UPDATE user_role SET withdrawn_at = NULL WHERE user_account_id = $1 AND role_id = $2',
      [world.approver.userAccountId, clientStation.roleId],
    )

    // (b) A role holder with no external link cannot act at the station.
    await ownerPool().query('DELETE FROM external_user_link WHERE user_account_id = $1', [world.approver.userAccountId])
    await expectFlagged()
    await ownerPool().query(
      `INSERT INTO external_user_link
         (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
          reverify_due_at, reverify_interval_days, invited_by, invited_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [link.user_account_id, link.client_id, link.contact_email, link.sponsor_contact,
        link.verified_at, link.reverify_due_at, link.reverify_interval_days, link.invited_by, link.invited_at],
    )

    // (c) A live link to another client is outside this sheet's client.
    await ownerPool().query(
      'UPDATE external_user_link SET client_id = $2 WHERE user_account_id = $1',
      [world.approver.userAccountId, externalClient.clientId],
    )
    await expectFlagged()
    await ownerPool().query(
      'UPDATE external_user_link SET client_id = $2 WHERE user_account_id = $1',
      [world.approver.userAccountId, world.org.clientId],
    )

    // (d) An offboarded holder is ineligible.
    await ownerPool().query(
      `UPDATE external_user_link
          SET offboarded_at = now(), offboarded_reason = 'انتهت علاقته بالعميل',
              offboarded_side = 'tajwal', offboarded_by = $2
        WHERE user_account_id = $1`,
      [world.approver.userAccountId, world.preparer.userAccountId],
    )
    await expectFlagged()

    // An active link still needs a live data scope under this client.
    await ownerPool().query(
      `UPDATE external_user_link
          SET offboarded_at = NULL, offboarded_reason = NULL, offboarded_side = NULL, offboarded_by = NULL
        WHERE user_account_id = $1`,
      [world.approver.userAccountId],
    )
    await ownerPool().query(
      'DELETE FROM data_scope WHERE user_account_id = $1 AND scope_kind = \'client\' AND scope_ref = $2',
      [world.approver.userAccountId, world.org.clientId],
    )
    await expectFlagged()

    // A required empty client station remains a permitted destination.
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [middle.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const detail = await forwarder.agent.get(`/api/daily-sheets/${sheet.id}/approval`)
    expect(detail.status, detail.text).toBe(200)
    expect.soft(detail.body.unstaffed_client_station_ids).toEqual(expect.arrayContaining([clientStation.id]))
    const forward = await forwarder.agent.post(`/api/approvals/${middle.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [clientStation.id],
    })
    expect(forward.status, forward.text).toBe(200)

    // (e) A correctly linked holder with a live client scope clears both advisories.
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'client', $3, 'seed', DATE '2020-01-01')`,
      [fixtureId('DSOC3BCLIENT', 1), world.approver.userAccountId, world.org.clientId],
    )
    expect.soft(await sheetFlags()).toEqual([])
    expect.soft(await chainFlags()).toEqual([])
  })
})
