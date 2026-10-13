import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'
import { fixtureId, seedDraftRuleSet } from '../../fixtures/p0/index.js'
import { seedRoutingWorld } from './fixtures.js'

describe('activation preview · preserved client-final classification days', () => {
  let app: TestApp
  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it.each([true, false])('counts only completed client-final days, per affected month (clientFinal=%s)', async (clientFinal) => {
    const world = await seedRoutingWorld(app,
      ['2026-09-01', '2026-09-02', '2026-09-03', '2026-10-01'], { clientFinal })
    for (const sheet of [world.sheets[0]!, world.sheets[2]!]) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
      const approved = await world.approver.agent.post(`/api/approvals/${world.final.id}/act`).send({
        subject_kind: 'daily_sheet', subject_ref: sheet.id, decision: 'approve', route: [],
      })
      expect(approved.status, approved.text).toBe(200)
    }
    const draftId = fixtureId('FX4PREVIEW', 1)
    await seedDraftRuleSet({ id: draftId, version: 2, createdBy: world.preparer.userAccountId })
    const reader = await app.asStaffWith(['rules.rule_set.read'])
    const before = (await ownerPool().query(
      'SELECT * FROM day_classification WHERE attendance_record_id = ANY($1::text[]) ORDER BY id',
      [world.records.map(row => row.id)],
    )).rows
    for (const [effectiveFrom, count] of [['2026-09-01', 2], ['2026-09-02', 1]] as const) {
      const response = await reader.agent.get(`/api/rule-sets/${draftId}/activation-preview`)
        .query({ effective_from: effectiveFrom })
      expect(response.status, response.text).toBe(200)
      expect(response.body.allowed).toBe(true)
      expect(response.body.recomputeMonths).toEqual(['2026-09', '2026-10'])
      expect(response.body.clientFinalPreservedByMonth).toEqual({
        '2026-09': clientFinal ? count : 0, '2026-10': 0,
      })
    }
    expect((await ownerPool().query(
      'SELECT * FROM day_classification WHERE attendance_record_id = ANY($1::text[]) ORDER BY id',
      [world.records.map(row => row.id)],
    )).rows).toEqual(before)
  })
})
