import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

describe('C · concurrent actors on one daily-sheet head', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('serializes the head update so exactly one actor moves it', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const secondApprover = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.act'],
    })
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)

    const body = {
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    }
    const [first, second] = await Promise.all([
      world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send(body),
      secondApprover.agent.post(`/api/approvals/${world.final.id}/act`).send(body),
    ])
    expect([first.status, second.status].sort()).toEqual([200, 409])
    const loser = first.status === 409 ? first : second
    expect(loser.body.code).toBe('NotAtStation')
    const { rows } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = $1 AND decision = 'approve'`,
      [sheet.id],
    )
    expect(rows[0]?.n).toBe(1)
  })

})
