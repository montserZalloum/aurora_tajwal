import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import type { ManualEntryWriteContext } from '../../../src/operations/attendance/grid/manual-entry.service.js'
import { postAdjustment } from '../../../src/operations/attendance/segments/conflict-resolution.service.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { readAttendanceDayApprovalPredicate } from '../../../src/kernel/approval/index.js'
import { reconcileLiveApprovalSheets } from '../../../src/surfaces/workflow/sheet-recheck.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

const SHEET_DATE = '2026-09-01'

describe('P4 change hook lock order', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('completes approval and adjustment interleavings without an attendance-row lock cycle (20 two-connection barriers)', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P4_LOCK_ORDER' })
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const world = await seedRoutingWorld(app, [SHEET_DATE], { n: 8500 + attempt })
      const chain = await configureRoutingChain(world, 8500 + attempt, [
        { sequence: 1, stationKind: 'preparer', roleCode: 'site_supervisor' },
        { sequence: 2, stationKind: 'custom', roleCode: 'department_head' },
      ])
      const final = chain.stations[1]!
      const sheet = world.sheets[0]!
      const submitted = await world.preparer.agent.post(`/api/daily-sheets/${sheet.id}/sign`).send({
        signed_by: null, note: null, route: [final.id],
      })
      expect(submitted.status, submitted.text).toBe(200)

      let writerLocked!: () => void
      const writerHasLock = new Promise<void>((resolve) => { writerLocked = resolve })
      let approvalLocked!: () => void
      const approvalHasLocks = new Promise<void>((resolve) => { approvalLocked = resolve })
      // Approval owns daily_sheet → approval_instance only. The writer can own the record
      // row while phase-4's re-check tries its nonblocking SKIP LOCKED transition.
      const approval = withTransaction(async (tx) => {
        await tx.query(
          'SELECT id FROM daily_sheet WHERE id = $1 FOR UPDATE',
          [sheet.id],
        )
        const { rows: instances } = await tx.query<{
          id: string
          submitted_fingerprint: string
        }>(
          `SELECT id, submitted_fingerprint FROM approval_instance
            WHERE daily_sheet_id = $1 AND state = 'at_station' FOR UPDATE`, [sheet.id],
        )
        const instance = instances[0]!
        await tx.query(
          `UPDATE approval_instance
              SET state = 'completed', current_station_id = NULL, current_station_since = NULL,
                  escalated_at = NULL, completed_at = now(), approved_fingerprint = submitted_fingerprint
            WHERE id = $1`, [instance.id],
        )
        approvalLocked()
        await writerHasLock
      })

      await approvalHasLocks
      const writer = withTransaction(async (tx) => {
        await tx.query('SELECT id FROM attendance_record WHERE id = $1 FOR UPDATE', [world.records[0]!.id])
        writerLocked()

        const { rows } = await tx.query<{ version: number }>(
          'SELECT version FROM attendance_record WHERE id = $1', [world.records[0]!.id],
        )
        const scope: ScopeContext = {
          principal: {
            userAccountId: world.approver.userAccountId,
            realm: 'staff',
            roles: ['department_head'],
            permissions: ['attendance.adjustment.create'],
            legalEntityId: world.org.legalEntityId,
          },
          scopes: [{ kind: 'department', ref: world.org.openDepartmentId }],
          asOf: SHEET_DATE,
        }
        const context: ManualEntryWriteContext = {
          actorId: world.approver.userAccountId,
          actorRole: 'department_head',
          realm: 'staff',
          requestId: ulid(),
          ip: undefined,
          legalEntityId: world.org.legalEntityId,
          scope,
          provenance: 'grid',
        }
        // PD-673 R4/R8: the hours-only write moved to `POST /attendance/{id}/adjustments`,
        // which is the endpoint that still takes a `to_seconds` target, and it runs the SAME
        // `withAttendanceSheetChangeBatch` change hook whose lock order this test is about.
        // The surviving kind for «8 h were credited, 7 h are payable» is `approved_reduction`
        // — `correction` is retired (R8) and a raise would be a `discretion` under BR-16.
        // ITS BASE IS THE DAY'S EFFECTIVE SEGMENT SECONDS (R8), so the world fixture must
        // seed `segmentSeconds: 28_800`: a 25 200 s target measured against the legacy
        // totals-only day (base 0) would be refused as a reduction that reduces nothing.
        return postAdjustment(
          world.records[0]!.id,
          {
            kind: 'approved_reduction',
            to_seconds: { seconds: 25_200 },
            reason_code_id: reasonCodeId,
            note: 'خصم متفق عليه',
            override_id: null,
            expected_version: rows[0]!.version,
          },
          context,
          scope,
        )
      })
      const [adjustResult] = await Promise.all([writer, approval])
      // R8's endpoint answers with the adjustment it wrote rather than a write trace, so the
      // proof that the writer returned normally is the row itself and the payable it moved —
      // which is more than the `trace_id` this asserted before, not less.
      expect(adjustResult.adjustment).toMatchObject({
        kind: 'approved_reduction',
        to_seconds: 25_200,
      })
      expect(adjustResult.adjustment.id).toEqual(expect.any(String))
      expect(adjustResult.record.payable_seconds, 'the interleaved write actually landed').toBe(25_200)

      const { rows: instance } = await ownerPool().query<{ id: string; cycle: number; state: string }>(
        'SELECT id, cycle, state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle DESC LIMIT 1', [sheet.id],
      )
      const latest = instance[0]
      if (!latest) throw new Error(`concurrency attempt ${attempt}: approval instance disappeared`)
      if (latest.state === 'completed') {
        const predicate = await readAttendanceDayApprovalPredicate(ownerPool(), {
          legalEntityId: world.org.legalEntityId,
          attendanceRecordIds: [world.records[0]!.id],
        })
        expect(predicate[0]).toMatchObject({ approved: false, reason: 'changed_after_approval' })
        await ownerPool().query(
          `INSERT INTO approval_reconciliation_checkpoint (id)
           VALUES ('attendance_sheet_instances')
           ON CONFLICT (id) DO UPDATE
             SET last_sheet_date = NULL, last_department_id = NULL, last_instance_id = NULL, updated_at = now()`,
        )
        await withTransaction((tx) => reconcileLiveApprovalSheets(tx, 250))
        const { rows: swept } = await ownerPool().query<{ cycle: number; state: string }>(
          'SELECT cycle, state FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle', [sheet.id],
        )
        expect(swept).toHaveLength(2)
        expect(swept[0]).toMatchObject({ cycle: 1, state: 'superseded' })
        expect(swept[1]).toMatchObject({ cycle: 2, state: 'returned' })
      } else {
        // Either interleaving outcome is safe: the writer reopens the instance now, or a
        // just-completed stale fingerprint remains predicate-false until the next sweep.
        expect(latest.state).toBe('returned')
        const predicate = await readAttendanceDayApprovalPredicate(ownerPool(), {
          legalEntityId: world.org.legalEntityId,
          attendanceRecordIds: [world.records[0]!.id],
        })
        expect(predicate[0]?.approved).toBe(false)
      }
    }
  })
})
