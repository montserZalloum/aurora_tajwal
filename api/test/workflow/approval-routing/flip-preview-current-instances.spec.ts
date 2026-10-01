import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApprovalReopenSource } from '../../../src/operations/rostering/flip/approval-reopen-source.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from './fixtures.js'

describe('R-6 approval preview source', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('lists the contract’s own daily sheets by current instance state and date range', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const completed = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: world.sheets[0]!.id,
      decision: 'approve',
      route: [],
    })
    expect(completed.status, completed.text).toBe(200)

    const source = createApprovalReopenSource()
    const touched = await source.touchedApprovedDays(world.contract.id, '2026-09-01')
    expect(source.name).toBe('ApprovalStations')
    expect(touched).toHaveLength(2)
    expect(touched).toEqual(expect.arrayContaining([
      expect.objectContaining({
        employment_contract_id: world.contract.id,
        date: '2026-09-01',
        station: 'custom',
        approval_state: 'completed',
      }),
      expect.objectContaining({
        employment_contract_id: world.contract.id,
        date: '2026-09-02',
        station: 'custom',
        approval_state: 'in_chain',
      }),
    ]))

    const fromSecondDay = await source.touchedApprovedDays(world.contract.id, '2026-09-02')
    expect(fromSecondDay).toHaveLength(1)
    expect(fromSecondDay[0]).toMatchObject({ date: '2026-09-02', approval_state: 'in_chain' })
  })
})
