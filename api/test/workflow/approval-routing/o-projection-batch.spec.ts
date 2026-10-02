import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DomainError } from '@tajwal/contracts'
import { appPool } from '../../../src/platform/db/pool.js'
import { assertCommonDailySheetRouteSignature } from '../../../src/surfaces/workflow/batch.service.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

describe('O · instance-owned approval state and common-route batch', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('requires workflow.approval.batch separately from workflow.approval.act', async () => {
    const world = await seedRoutingWorld(app)
    const actOnly = await app.asStaffWith(['workflow.approval.act'])
    const response = await actOnly.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: { department_id: world.org.openDepartmentId, date_from: '2026-09-01', date_to: '2026-09-01' },
      filter: { exclude_flagged: true },
      expected_count: 0,
      reason: 'اختبار صلاحية الاعتماد الجماعي',
      route: [],
    })
    expect(response.status, response.text).toBe(403)
  })

  it('refuses a common route when carry-through resolves to a different effective approver', () => {
    const firstSheet = JSON.stringify({
      entries: [{ station_id: 'optional-1', carried: true, acting_for_user_id: 'manager-a', delegation_id: 'delegation-a' }],
      pending_station_id: 'final',
      completed: false,
    })
    const secondSheet = JSON.stringify({
      entries: [{ station_id: 'optional-1', carried: true, acting_for_user_id: 'manager-b', delegation_id: 'delegation-b' }],
      pending_station_id: 'final',
      completed: false,
    })
    expect(() => assertCommonDailySheetRouteSignature(firstSheet, secondSheet, 'sheet-2')).toThrowError(DomainError)
    try {
      assertCommonDailySheetRouteSignature(firstSheet, secondSheet, 'sheet-2')
    } catch (error) {
      expect(error).toMatchObject({
        code: 'InvalidRoute',
        status: 422,
        details: { daily_sheet_id: 'sheet-2' },
      })
    }
  })

  it('batches sheets only when one common route is valid and stores completion on the instances', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'اعتماد كشفين بالمسار المشترك',
      route: [],
    })
    expect(response.status, response.text).toBe(200)
    expect(response.body.approved_count).toBe(2)
    expect(response.body.excluded).toEqual([])

    const { rows: states } = await ownerPool().query<{ daily_sheet_id: string; state: string }>(
      `SELECT daily_sheet_id, state FROM approval_instance
        WHERE daily_sheet_id = ANY($1::text[]) ORDER BY daily_sheet_id`,
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(states).toHaveLength(2)
    expect(states.every((row) => row.state === 'completed')).toBe(true)
    const { rows: batchedActions } = await ownerPool().query<{ count: number; batch_id: string | null }>(
      `SELECT count(*)::int AS count, min(batch_id) AS batch_id FROM approval_action
        WHERE subject_kind = 'daily_sheet' AND subject_ref = ANY($1::text[]) AND batch_id IS NOT NULL`,
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(batchedActions[0]?.count).toBe(2)
    expect(batchedActions[0]?.batch_id).toBe(response.body.batch_id)
    const { rows: completionNotice } = await ownerPool().query<{ kind: string; recipient_user_id: string }>(
      `SELECT kind, recipient_user_id FROM notification
        WHERE entity_type = 'approval_batch' AND entity_id = $1`,
      [response.body.batch_id],
    )
    expect(completionNotice).toEqual([{
      kind: 'batch_completed',
      recipient_user_id: world.approver.userAccountId,
    }])
    const { rows: completedFingerprint } = await ownerPool().query<{ state: string; approved_fingerprint: string | null }>(
      `SELECT state, approved_fingerprint FROM approval_instance
        WHERE daily_sheet_id = $1 ORDER BY cycle DESC LIMIT 1`,
      [world.sheets[0]!.id],
    )
    expect(completedFingerprint[0]?.state).toBe('completed')
    expect(completedFingerprint[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)
  })

  it('rolls back every member and the batch row when a later sheet action fails', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    await ownerPool().query('DROP TRIGGER IF EXISTS approval_route_test_fail_batch ON approval_action')
    await ownerPool().query('DROP FUNCTION IF EXISTS approval_route_test_fail_batch()')
    await ownerPool().query(`
      CREATE FUNCTION approval_route_test_fail_batch() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.subject_kind = 'daily_sheet'
           AND NEW.subject_ref = '${world.sheets[1]!.id}'
           AND NEW.decision = 'approve'
           AND NEW.batch_id IS NOT NULL THEN
          RAISE EXCEPTION 'injected daily-sheet batch failure';
        END IF;
        RETURN NEW;
      END $$`)
    await ownerPool().query(`
      CREATE TRIGGER approval_route_test_fail_batch BEFORE INSERT ON approval_action
      FOR EACH ROW EXECUTE FUNCTION approval_route_test_fail_batch()`)

    try {
      const failed = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
        scope: {
          department_id: world.org.openDepartmentId,
          date_from: '2026-09-01',
          date_to: '2026-09-02',
        },
        filter: { exclude_flagged: true },
        expected_count: 2,
        reason: 'اختبار تراجع الدفعة عند تعطل كشف لاحق',
        route: [],
      })
      expect(failed.status, failed.text).toBe(500)

      const { rows: batchRows } = await ownerPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM approval_batch
          WHERE station_id = $1 AND actor_id = $2 AND scope_ref ->> 'department_id' = $3`,
        [world.final.id, world.approver.userAccountId, world.org.openDepartmentId],
      )
      expect(batchRows[0]?.n).toBe(0)
      const { rows: actions } = await ownerPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM approval_action
          WHERE subject_kind = 'daily_sheet' AND subject_ref = ANY($1::text[]) AND decision = 'approve'`,
        [world.sheets.map((sheet) => sheet.id)],
      )
      expect(actions[0]?.n).toBe(0)
      const { rows: instances } = await ownerPool().query<{ state: string; current_station_id: string | null }>(
        `SELECT state, current_station_id FROM approval_instance
          WHERE daily_sheet_id = ANY($1::text[]) ORDER BY daily_sheet_id`,
        [world.sheets.map((sheet) => sheet.id)],
      )
      expect(instances).toHaveLength(2)
      expect(instances.every((instance) => instance.state === 'at_station' && instance.current_station_id === world.final.id)).toBe(true)
    } finally {
      await ownerPool().query('DROP TRIGGER IF EXISTS approval_route_test_fail_batch ON approval_action')
      await ownerPool().query('DROP FUNCTION IF EXISTS approval_route_test_fail_batch()')
    }
  })

  it('excludes a flagged sheet as one unit and reports its worker row', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }
    // Projection writes during sign recalculate this stored roster fact. Pin it after
    // hand-over so the batch flag path sees a stable flagged row in this test fixture.
    const connection = await ownerPool().connect()
    try {
      await connection.query('BEGIN')
      await connection.query("SELECT set_config('tajwal.out_of_roster_refresh', 'on', true)")
      await connection.query('UPDATE attendance_record SET out_of_roster = true WHERE id = $1', [world.records[0]!.id])
      const { rows: flags } = await connection.query<{ flag: string }>(
        'SELECT flag FROM approval_subject_flag WHERE attendance_record_id = $1',
        [world.records[0]!.id],
      )
      expect(flags).toContainEqual({ flag: 'out_of_roster' })
      await connection.query('COMMIT')
    } catch (error) {
      await connection.query('ROLLBACK')
      throw error
    } finally {
      connection.release()
    }
    const { rows: appFlags } = await appPool().query<{ flag: string }>(
      'SELECT flag FROM approval_subject_flag WHERE attendance_record_id = $1',
      [world.records[0]!.id],
    )
    expect(appFlags).toContainEqual({ flag: 'out_of_roster' })

    const staleCount = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'اختبار عدد قديم مع كشف معلّم',
      route: [],
    })
    expect(staleCount.status).toBe(409)
    expect(staleCount.body.code).toBe('CountMismatch')
    expect(staleCount.body.details).toMatchObject({ current_count: 1, flagged_count: 1 })
    const { rows: noBatchYet } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_batch
        WHERE station_id = $1 AND actor_id = $2 AND scope_ref ->> 'department_id' = $3`,
      [world.final.id, world.approver.userAccountId, world.org.openDepartmentId],
    )
    expect(noBatchYet[0]?.count).toBe(0)

    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 1,
      reason: 'استثناء كشف ذي مؤشر واعتماد الباقي',
      route: [],
    })
    expect(response.status, response.text).toBe(200)
    expect(response.body.approved_count).toBe(1)
    expect(response.body.excluded).toEqual([
      expect.objectContaining({
        attendance_record_id: world.records[0]!.id,
        flags: [expect.objectContaining({ flag: 'out_of_roster' })],
      }),
    ])
    const { rows } = await ownerPool().query<{ daily_sheet_id: string; state: string }>(
      `SELECT daily_sheet_id, state FROM approval_instance
        WHERE daily_sheet_id = ANY($1::text[]) ORDER BY daily_sheet_id`,
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.daily_sheet_id === world.sheets[0]!.id)?.state).toBe('at_station')
    expect(rows.find((row) => row.daily_sheet_id === world.sheets[1]!.id)?.state).toBe('completed')
  })

  it('rejects an invalid common route before writing batch evidence', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null,
        note: null,
        route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'مسار جماعي غير صالح',
      route: [world.origin.id],
    })
    expect(response.status).toBe(422)
    expect(['InvalidNextStation', 'InvalidRoute']).toContain(response.body.code)
    const { rows: batches } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_batch
        WHERE station_id = $1 AND actor_id = $2 AND scope_ref ->> 'department_id' = $3`,
      [world.final.id, world.approver.userAccountId, world.org.openDepartmentId],
    )
    expect(batches[0]?.n).toBe(0)
  })

  it('O1 · rolls back when the common destination is eligible for only some selected sheet dates', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01', '2026-09-02'])
    const chain = await configureRoutingChain(world, 8205, [
      { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor', required: true },
      { sequence: 2, stationKind: 'supervisor', roleCode: 'department_head', required: true },
      { sequence: 3, stationKind: 'custom', roleCode: 'project_manager', required: false },
      { sequence: 4, stationKind: 'custom', roleCode: 'hr', required: true },
    ])
    const current = chain.stations[1]!
    const optional = chain.stations[2]!
    const final = chain.stations[3]!
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [current.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const { rows: projectManagerRole } = await ownerPool().query<{ id: string }>(
      "SELECT id FROM role WHERE code = 'project_manager'",
    )
    await ownerPool().query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from, valid_to)
       VALUES ($1, $2, $3, 'seed', DATE '2026-09-01', DATE '2026-09-02')`,
      [fixtureId('URBATCHPM', 1), world.approver.userAccountId, projectManagerRole[0]!.id],
    )

    const response = await world.approver.agent.post(`/api/approvals/${current.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: '2026-09-01',
        date_to: '2026-09-02',
      },
      filter: { exclude_flagged: true },
      expected_count: 2,
      reason: 'اختبار وجهة صالحة لبعض الكشوف فقط',
      route: [optional.id, final.id],
    })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('InvalidRoute')
    const { rows: evidence } = await ownerPool().query<{ batches: number; approvals: number }>(
      `SELECT
         (SELECT count(*)::int FROM approval_batch WHERE station_id = $1 AND actor_id = $2) AS batches,
         (SELECT count(*)::int FROM approval_action WHERE subject_kind = 'daily_sheet'
            AND subject_ref = ANY($3::text[]) AND decision = 'approve') AS approvals`,
      [current.id, world.approver.userAccountId, world.sheets.map((sheet) => sheet.id)],
    )
    expect(evidence[0]).toEqual({ batches: 0, approvals: 0 })
    const { rows: states } = await ownerPool().query<{ current_station_id: string | null }>(
      'SELECT current_station_id FROM approval_instance WHERE daily_sheet_id = ANY($1::text[])',
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(states).toHaveLength(2)
    expect(states.every((row) => row.current_station_id === current.id)).toBe(true)
  })

  it('scales the sheet inbox and common-route transaction across 16 daily sheets', async () => {
    const dates = Array.from({ length: 16 }, (_, index) => `2026-09-${String(index + 1).padStart(2, '0')}`)
    const world = await seedRoutingWorld(app, dates)
    for (const sheet of world.sheets) {
      const signed = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [world.final.id],
      })
      expect(signed.status, signed.text).toBe(200)
    }

    const response = await world.approver.agent.post(`/api/approvals/${world.final.id}/batch`).send({
      scope: {
        department_id: world.org.openDepartmentId,
        date_from: dates[0],
        date_to: dates.at(-1),
      },
      filter: { exclude_flagged: true },
      expected_count: world.sheets.length,
      reason: 'اعتماد دفعة من ستة عشر كشفاً',
      route: [],
    })
    expect(response.status, response.text).toBe(200)
    expect(response.body.approved_count).toBe(16)
    const { rows: completed } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM approval_instance
        WHERE daily_sheet_id = ANY($1::text[]) AND state = 'completed'`,
      [world.sheets.map((sheet) => sheet.id)],
    )
    expect(completed[0]?.count).toBe(16)
  }, 60_000)
})
