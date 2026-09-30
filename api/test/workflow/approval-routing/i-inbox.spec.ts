import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'
import { seedUser } from '../../fixtures/p0/index.js'

describe('I · daily-sheet inbox and station queue', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('pages sheet rows and returns receipt counts and worker flags with Arabic reasons', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(sign.status, sign.text).toBe(200)
    }

    const connection = await ownerPool().connect()
    try {
      await connection.query('BEGIN')
      await connection.query("SELECT set_config('tajwal.out_of_roster_refresh', 'on', true)")
      await connection.query('UPDATE attendance_record SET out_of_roster = true WHERE id = $1', [world.records[0]!.id])
      await connection.query('COMMIT')
    } catch (error) {
      await connection.query('ROLLBACK')
      throw error
    } finally {
      connection.release()
    }

    const response = await world.approver.agent.get(
      `/api/approvals/${world.final.id}/queue?department_id=${world.org.openDepartmentId}` +
      '&date_from=2026-09-01&date_to=2026-09-02&with_receipt=true&page=1&limit=10',
    )
    expect(response.status, response.text).toBe(200)
    expect(response.body).toMatchObject({ total_row_count: 2, flagged_count: 1 })
    expect(response.body.view_receipt_id).toEqual(expect.any(String))
    expect(response.body.rows).toHaveLength(2)
    expect(response.body.rows.flatMap((row: { workers: Array<{ attendance_record_id: string; flags: unknown[] }> }) => row.workers)
      .find((worker: { attendance_record_id: string }) => worker.attendance_record_id === world.records[0]!.id)?.flags)
      .toContainEqual({ flag: 'out_of_roster', reason_ar: 'خارج الجدول' })

    const { rows: receiptRows } = await ownerPool().query<{
      station_id: string
      actor_id: string
      subject_count: number
      flagged_count: number
      scope_ref: { department_id: string; date_from: string; date_to: string }
    }>(
      `SELECT station_id, actor_id, subject_count, flagged_count, scope_ref
         FROM station_view_receipt WHERE id = $1`,
      [response.body.view_receipt_id],
    )
    expect(receiptRows[0]).toMatchObject({
      station_id: world.final.id,
      actor_id: world.approver.userAccountId,
      subject_count: 2,
      flagged_count: 1,
      scope_ref: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
    })

    const flagged = await world.approver.agent.get(
      `/api/approvals/inbox?station_id=${world.final.id}&department_id=${world.org.openDepartmentId}` +
      '&date_from=2026-09-01&date_to=2026-09-02&flagged=true&page=1&limit=1',
    )
    expect(flagged.status, flagged.text).toBe(200)
    expect(flagged.body.total_row_count).toBe(1)
    expect(flagged.body.rows[0]?.daily_sheet_id).toBe(world.sheets[0]!.id)
  })

  it('shows a returned sheet to a holder of any station in its head group', async () => {
    const world = await seedRoutingWorld(app)
    const chain = await configureRoutingChain(world, 8701, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const [origin, supervisor, projectManager, final] = chain.stations
    if (!origin || !supervisor || !projectManager || !final) throw new Error('inbox chain fixture is incomplete')
    const { id: senderId } = await seedUser({
      roles: [
        { code: 'department_head', permissions: ['workflow.approval.act'] },
        { code: 'project_manager', permissions: ['workflow.approval.act'] },
      ],
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
    })
    const sender = await app.as(senderId)
    const returnedGroupReader = await seedStationActor(app, {
      roleCode: 'department_head',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.read'],
    })
    const finalApprover = await seedStationActor(app, {
      roleCode: 'hr',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['workflow.approval.reject'],
    })
    const reasonCodeId = await seedReasonCode({ domain: 'workflow', code: 'ROUTING_INBOX_RETURN' })
    const sheet = world.sheets[0]!

    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [supervisor.id],
    })
    expect(sign.status, sign.text).toBe(200)
    const carry = await sender.post(`/api/approvals/${supervisor.id}/act`).send({
      subject_kind: 'daily_sheet',
      subject_ref: sheet.id,
      decision: 'approve',
      route: [projectManager.id, final.id],
    })
    expect(carry.status, carry.text).toBe(200)
    const reject = await finalApprover.agent.post(`/api/approvals/daily_sheet/${sheet.id}/reject`).send({
      station_id: final.id,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(reject.status, reject.text).toBe(200)
    expect(reject.body.moved_to_station?.id).toBe(projectManager.id)

    const inbox = await returnedGroupReader.agent.get(
      `/api/approvals/${supervisor.id}/queue?department_id=${world.org.openDepartmentId}` +
      '&date_from=2026-09-01&date_to=2026-09-01',
    )
    expect(inbox.status, inbox.text).toBe(200)
    expect(inbox.body.rows).toHaveLength(1)
    expect(inbox.body.rows[0]).toMatchObject({
      daily_sheet_id: sheet.id,
      state: 'returned',
      current_station_id: projectManager.id,
      action_station_id: supervisor.id,
      acting_for_user_id: null,
    })
    expect(inbox.body.rows[0]?.workers[0]?.flags).toContainEqual({
      flag: 'prior_rejection',
      reason_ar: 'رفض سابق',
    })
  })

  it('counts breached daily-sheet instances in approval stats', async () => {
    const world = await seedRoutingWorld(app)
    const sheet = world.sheets[0]!
    const sign = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
      signed_by: null,
      note: null,
      route: [world.final.id],
    })
    expect(sign.status, sign.text).toBe(200)
    await ownerPool().query(
      'UPDATE approval_instance SET escalated_at = now() WHERE daily_sheet_id = $1',
      [sheet.id],
    )

    const stats = await world.approver.agent.get(
      `/api/approvals/stats?department_id=${world.org.openDepartmentId}`,
    )
    expect(stats.status, stats.text).toBe(200)
    expect(stats.body.departments).toContainEqual(expect.objectContaining({
      department_id: world.org.openDepartmentId,
      sla_breaches: 1,
    }))
  })

  it('requires a fresh exception-view receipt when the batch threshold is exceeded', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }
    await ownerPool().query(
      `INSERT INTO workflow_setting (legal_entity_id, batch_view_threshold, view_receipt_ttl_minutes)
       VALUES ($1, 1, 30)
       ON CONFLICT (legal_entity_id) DO UPDATE
         SET batch_view_threshold = 1, view_receipt_ttl_minutes = 30`,
      [world.org.legalEntityId],
    )
    const batchBody = {
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'اعتماد كشفين بعد عرض الاستثناءات',
      route: [],
    }

    const withoutReceipt = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send(batchBody)
    expect(withoutReceipt.status).toBe(409)
    expect(withoutReceipt.body.code).toBe('ExceptionsNotViewed')

    const queueUrl = `/api/approvals/${world.final.id}/queue?department_id=${world.org.openDepartmentId}` +
      '&date_from=2026-09-01&date_to=2026-09-02&with_receipt=true'
    const firstView = await world.approver.agent.get(queueUrl)
    expect(firstView.status, firstView.text).toBe(200)
    const staleReceiptId = firstView.body.view_receipt_id as string
    await ownerPool().query(
      'UPDATE station_view_receipt SET viewed_at = now() - interval \'31 minutes\' WHERE id = $1',
      [staleReceiptId],
    )

    const withStaleReceipt = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      ...batchBody,
      view_receipt_id: staleReceiptId,
    })
    expect(withStaleReceipt.status).toBe(409)
    expect(withStaleReceipt.body.code).toBe('ExceptionsNotViewed')

    const freshView = await world.approver.agent.get(queueUrl)
    expect(freshView.status, freshView.text).toBe(200)
    const accepted = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      ...batchBody,
      view_receipt_id: freshView.body.view_receipt_id,
    })
    expect(accepted.status, accepted.text).toBe(200)
    expect(accepted.body.approved_count).toBe(2)
  })
})
