import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedStationActor } from '../../fixtures/p6/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedRoutingWorld } from '../../workflow/approval-routing/fixtures.js'
import { attendanceRecordWriteHooks } from '../../../src/operations/attendance/records/write-hooks.js'

/**
 * PD-673 lane R2 follow-up 1 and 2 — the two things the WS-D1 split of the manual grid's single
 * door quietly lost, each witnessed against main's behaviour (cfa01019).
 *
 * `GridService.adjust` was the one door every hand-made change went through, and it asked TWO
 * questions of every write: «may this principal make this edit» (`authorizeManualEdit` — the
 * permission, else a returned internal approval station, else 403) and «which station authorised
 * it» (the grant, stamped on the audit row). It also dispatched the `attendance_change`
 * classification run, like every other attendance writer.
 *
 * WS-D1 replaced it with two writers, each of which writes its own audit. Both kept the
 * RECORD question and dropped the AUTHORISATION one; `postAdjustment` additionally never
 * dispatched the hooks. The route guards could not cover the gap: they admit EITHER
 * `attendance.adjustment.create` OR `workflow.approval.act`, so a principal holding the act
 * permission — which every station holder has, and which is a licence to act on the sheets in
 * front of them, not on any day in the estate — passed straight through to a write.
 *
 * The actor here is exactly that principal: `workflow.approval.act` and nothing else, and NO
 * returned instance. On main every one of these writes was refused 403; on the branch they
 * succeeded.
 */
describe('PD-654 · the split doors kept asking the record question and dropped the authority one', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
    await seedAttendanceRuleLayer()
  })
  afterAll(async () => {
    await app?.close()
  })

  /** `workflow.approval.act` only: passes every route guard, holds no attendance authority. */
  async function actOnlyStation(departmentId: string) {
    return seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: departmentId }],
      permissions: ['workflow.approval.act', 'workflow.approval.read'],
    })
  }

  async function versionOf(recordId: string): Promise<number> {
    const { rows } = await ownerPool().query<{ version: number }>(
      'SELECT version FROM attendance_record WHERE id = $1',
      [recordId],
    )
    return rows[0]!.version
  }

  it('refuses a bare-number paste cell on an existing day for an act-permission holder with no returned grant', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { attendedSegmentSeconds: 28_800 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'R2_AUTH_PASTE' })
    const actor = await actOnlyStation(world.org.openDepartmentId)
    const recordId = world.records[0]!.id

    const preview = await world.preparer.agent.post('/api/attendance/paste').send({
      department: world.org.openDepartmentId,
      period: '2026-09',
      anchor: { employment_contract_id: world.contract.id, day: 1 },
      block: [['7']],
      exceptions_only: false,
      reason_code_id: reasonCodeId,
      note: null,
    })
    expect(preview.status, preview.text).toBe(200)
    expect(preview.body.totals.change).toBe(1)

    const applied = await actor.agent.post(`/api/attendance/paste/${preview.body.diff_id}/apply`).send({
      reason_code_id: reasonCodeId,
      note: null,
      expected_change_count: preview.body.totals.change,
    })
    // The refusal `authorizeManualEdit` throws on main, word for word.
    expect(applied.status, applied.text).toBe(403)
    expect(applied.body.code).toBe('PermissionDenied')
    expect(applied.body.details.required).toEqual(['attendance.adjustment.create'])

    // …and the day is untouched, which is the half a 403 with a side effect would hide.
    const { rows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [recordId],
    )
    expect(rows[0]?.payable_seconds).toBe(28_800)
  })

  it('refuses PUT /attendance/{id}/segments to the same principal, and to nobody with the permission', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { attendedSegmentSeconds: 28_800 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'R2_AUTH_SEGS' })
    const recordId = world.records[0]!.id
    const actor = await actOnlyStation(world.org.openDepartmentId)
    const body = {
      segments: [{ in_at: '09:00', out_at: '17:00' }],
      reason_code_id: reasonCodeId,
      note: null,
    }

    const refused = await actor.agent
      .put(`/api/attendance/${recordId}/segments`)
      .send({ ...body, expected_version: await versionOf(recordId) })
    expect(refused.status, refused.text).toBe(403)
    expect(refused.body.code).toBe('PermissionDenied')

    // The control: the same act by a principal that HOLDS the permission still lands, so the 403
    // above is the authority being asked and not the route being closed.
    const permitted = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })
    const allowed = await permitted.agent
      .put(`/api/attendance/${recordId}/segments`)
      .send({ ...body, expected_version: await versionOf(recordId) })
    expect(allowed.status, allowed.text).toBe(200)
  })

  it('refuses POST /attendance/{id}/adjustments to the same principal', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { attendedSegmentSeconds: 28_800 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'R2_AUTH_ADJ' })
    const recordId = world.records[0]!.id
    const actor = await actOnlyStation(world.org.openDepartmentId)

    const refused = await actor.agent.post(`/api/attendance/${recordId}/adjustments`).send({
      kind: 'approved_reduction',
      to_seconds: { seconds: 25_200 },
      reason_code_id: reasonCodeId,
      note: null,
      override_id: null,
      expected_version: await versionOf(recordId),
    })
    expect(refused.status, refused.text).toBe(403)
    expect(refused.body.code).toBe('PermissionDenied')
  })

  /**
   * The record ids `postAdjustment` dispatched classification work for, observed on the hook bus.
   *
   * Observed HERE rather than by counting `classification_run` rows, and the reason is worth
   * stating: whether a dispatch lands as an inline run or as a durable queued request is F3's
   * decision and moves with the active rule set, so a row-counting witness would be asserting
   * something about the fixture's classification state rather than about this writer. The bus is
   * where the question actually lives — «did this write dispatch at all?» — and that is the gap.
   */
  async function recordDispatchedBy(
    act: () => Promise<unknown>,
  ): Promise<string[]> {
    const seen: string[] = []
    const previous = attendanceRecordWriteHooks.register('r2_post_adjustment_witness', async (event) => {
      seen.push(...event.attendanceRecordIds)
    })
    try {
      await act()
    } finally {
      if (previous) attendanceRecordWriteHooks.register('r2_post_adjustment_witness', previous)
      else attendanceRecordWriteHooks.unregister('r2_post_adjustment_witness')
    }
    return seen
  }

  it('dispatches the attendance_change hooks for a direct adjustment, so the re-derived payable is what payroll reads', async () => {
    const world = await seedRoutingWorld(app, ['2026-09-01'], { attendedSegmentSeconds: 28_800 })
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'R2_HOOKS_ADJ' })
    const recordId = world.records[0]!.id
    const permitted = await seedStationActor(app, {
      roleCode: 'data_entry',
      scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
      permissions: ['attendance.adjustment.create'],
    })

    let status = 0
    const dispatched = await recordDispatchedBy(async () => {
      const applied = await permitted.agent.post(`/api/attendance/${recordId}/adjustments`).send({
        kind: 'approved_reduction',
        to_seconds: { seconds: 25_200 },
        reason_code_id: reasonCodeId,
        note: null,
        override_id: null,
        expected_version: await versionOf(recordId),
      })
      status = applied.status
      expect(applied.status, applied.text).toBe(200)
    })

    // The gap: this write moves `payable_seconds`, and it was the ONE attendance writer that never
    // dispatched the run. A caller arriving through paste was masked by that service's own blanket
    // dispatch, so only the direct route showed it.
    expect(status).toBe(200)
    expect(dispatched).toContain(recordId)

    // …and the number the write returned is the number on the record, not a value only the
    // response knew about.
    const { rows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [recordId],
    )
    expect(rows[0]?.payable_seconds).toBe(25_200)
  })
})
