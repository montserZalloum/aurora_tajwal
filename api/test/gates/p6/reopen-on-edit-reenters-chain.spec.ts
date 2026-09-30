import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'

/**
 * Re-pinned by PD-639: hand-over snapshots and the approved fingerprint are
 * the phase-1 baseline for change reconciliation. The old record-level
 * reopen-on-edit transition is superseded; edit reconciliation lands in phase 4.
 */

describe('gates/p6 · PD-639 fingerprint baseline for future edit reconciliation', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('pins matching submitted/approved fingerprints and immutable hand-over snapshots on completion', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const approve = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [],
    })
    expect(approve.status, approve.text).toBe(200)

    const { rows: instance } = await ownerPool().query<{
      state: string
      submitted_fingerprint: string
      approved_fingerprint: string | null
    }>(
      'SELECT state, submitted_fingerprint, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1',
      [sheet.id],
    )
    expect(instance[0]?.state).toBe('completed')
    expect(instance[0]?.approved_fingerprint).toBe(instance[0]?.submitted_fingerprint)
    const { rows: snapshots } = await ownerPool().query<{ action_id: string; fingerprint: string }>(
      `SELECT snapshot.action_id, snapshot.fingerprint FROM approval_sheet_snapshot snapshot
        JOIN approval_instance ai ON ai.id = snapshot.instance_id
        WHERE ai.daily_sheet_id = $1 ORDER BY snapshot.captured_at, snapshot.action_id`,
      [sheet.id],
    )
    expect(snapshots).toHaveLength(2)
    expect(snapshots.every((snapshot) => snapshot.fingerprint === instance[0]?.submitted_fingerprint)).toBe(true)
  })
})
