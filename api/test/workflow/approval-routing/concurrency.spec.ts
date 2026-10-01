import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ulid } from 'ulid'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import type { ManualEntryWriteContext } from '../../../src/operations/attendance/grid/manual-entry.service.js'
import { createGridService } from '../../../src/operations/attendance/grid.factories.js'
import { withTransaction, type Tx } from '../../../src/platform/db/tx.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { configureRoutingChain, seedRoutingWorld } from './fixtures.js'

const SHEET_DATE = '2026-09-01'

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForApprovalProjectionWait(tx: Tx): Promise<void> {
  const deadline = Date.now() + 5_000
  let blockedQueries: string[] = []
  while (Date.now() < deadline) {
    const { rows } = await tx.query<{ query: string }>(
      `SELECT query FROM pg_stat_activity
        WHERE pid <> pg_backend_pid() AND datname = current_database()
          AND wait_event_type = 'Lock'`,
    )
    blockedQueries = rows.map((row) => row.query)
    if (blockedQueries.some((query) => /\battendance_record\b/i.test(query))) return
    await pause(10)
  }
  throw new Error(`approval transaction did not reach its attendance projection update; blocked=${JSON.stringify(blockedQueries)}`)
}

describe('P4 change hook lock order', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('completes approval lock/projection and adjust interleavings without leaking 40P01 (20 two-connection barriers)', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'P4_LOCK_ORDER' })
    const grid = createGridService()
    const { rows: projectionColumns } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'attendance_record'
          AND column_name = ANY(ARRAY['status', 'current_station_id', 'current_station_since', 'escalated_at'])`,
    )
    const hasProjection = projectionColumns[0]?.count === 4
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
      // Mirror the production approval lock sequence and projection write on a second
      // connection. HTTP authorization runs before that sequence and is not the lock edge
      // under test. The writer can already own the record row when its sheet re-check runs.
      const approval = withTransaction(async (tx) => {
        const { rows: sheets } = await tx.query<{
          id: string
          legal_entity_id: string
          department_id: string
          sheet_date: string
        }>(
          `SELECT id, legal_entity_id, department_id, sheet_date::text AS sheet_date
             FROM daily_sheet WHERE id = $1 FOR UPDATE`, [sheet.id],
        )
        const lockedSheet = sheets[0]!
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
        if (hasProjection) {
          await tx.query(
            `UPDATE attendance_record
                SET status = 'approved', current_station_id = NULL,
                    current_station_since = NULL, escalated_at = NULL
              WHERE legal_entity_id = $1 AND department_id = $2 AND entry_date = $3::date`,
            [lockedSheet.legal_entity_id, lockedSheet.department_id, lockedSheet.sheet_date],
          )
        }
      })

      await approvalHasLocks
      const writer = withTransaction(async (tx) => {
        await tx.query('SELECT id FROM attendance_record WHERE id = $1 FOR UPDATE', [world.records[0]!.id])
        writerLocked()
        if (hasProjection) await waitForApprovalProjectionWait(tx)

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
        return grid.adjust(world.records[0]!.id, {
          kind: 'correction',
          to_seconds: { seconds: 25_200 },
          reason_code_id: reasonCodeId,
          note: null,
          override_id: null,
          expected_version: rows[0]!.version,
        }, context)
      })
      const [adjustResult] = await Promise.all([writer, approval])
      expect(adjustResult.trace_id).toEqual(expect.any(String))

      const { rows: instance } = await ownerPool().query<{ state: string }>(
        'SELECT state FROM approval_instance WHERE daily_sheet_id = $1', [sheet.id],
      )
      expect(instance[0]?.state).toBe('completed')
    }
  })
})
