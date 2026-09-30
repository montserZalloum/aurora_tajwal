import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/** Re-pinned by PD-637: a daily-sheet sign starts one client-chain instance atomically. */

describe('gates/p6 · PD-637 sign enters the pinned daily-sheet chain', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('writes a daily_sheet submit action and projects its pending station to worker rows', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const response = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(response.status, response.text).toBe(200)

    const { rows: actions } = await ownerPool().query<{ subject_kind: string; decision: string; instance_id: string | null }>(
      'SELECT subject_kind, decision, instance_id FROM approval_action WHERE subject_ref = $1',
      [sheet.id],
    )
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ subject_kind: 'daily_sheet', decision: 'submit' })
    expect(actions[0]?.instance_id).not.toBeNull()
    const { rows: instance } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
      'SELECT state, current_station_id FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]).toEqual({ state: 'at_station', current_station_id: world.final.id })
    const { rows: projected } = await ownerPool().query<{ status: string; current_station_id: string | null }>(
      'SELECT status, current_station_id FROM attendance_record WHERE id = $1',
      [world.records[0]!.id],
    )
    expect(projected[0]).toEqual({ status: 'in_chain', current_station_id: world.final.id })
  })
})
