import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import {
  enqueueClassificationRequestScopes,
  attendanceRecordWriteHooks,
} from '../../../src/operations/attendance/index.js'
import {
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { PayrollRunModule } from '../../../src/money/payroll/payroll-run.module.js'
import { replacePunchPair } from '../../../src/operations/attendance/segments/conflict-resolution.service.js'
import { drainClassificationRequests } from '../../../src/operations/classification/request-drain.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction } from '../../../src/platform/db/tx.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const DATE = '2026-05-12'
const TEST_HOOK = 'g93_sick_lock_order_test_gate'

describe('G-93 · T-6 re-pair versus durable classification drain lock order', () => {
  let app: TestApp
  let targetRecordId: string | null = null
  let releaseWriteHook: (() => void) | null = null
  let signalWriteHook: (() => void) | null = null
  let writeGate: Promise<void> | null = null

  beforeAll(async () => {
    // Register before Nest constructs ClassificationModule so the barrier pauses after the
    // attendance row write and immediately before the production classification consumer.
    attendanceRecordWriteHooks.register(TEST_HOOK, async (event) => {
      if (targetRecordId === null || !event.attendanceRecordIds.includes(targetRecordId)) return
      signalWriteHook?.()
      if (writeGate) await writeGate
    })
    app = await createTestApp()
  })

  afterAll(async () => {
    attendanceRecordWriteHooks.unregister(TEST_HOOK)
    await app?.close()
  })

  beforeEach(async () => {
    await seedPayrollRuleLayer()
  })

  it('lets the real re-pair commit while the real request drain owns classification and waits on its row', async () => {
    const types = await seedLeaveTypesFixture()
    const sickTypeId = types.SICK
    if (!sickTypeId) throw new Error('seedLeaveTypesFixture returned no SICK type')
    const month = await seedPayrollMonthFixture({
      period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], ssEnrolled: false,
    })
    const leave = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: sickTypeId,
      from: DATE, to: DATE, days: '1.00', status: 'approved',
    })
    const attendance = await seedAttendanceRecordFixture({
      employmentContractId: month.contract.id, departmentId: month.department.id,
      entryDate: DATE, deviceSeconds: 8 * 3600, payableSeconds: 8 * 3600,
    })
    const pairId = attendance.pairIds[0]
    if (!pairId) throw new Error('expected the attendance fixture to include its effective pair')
    targetRecordId = attendance.id
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'G93_REPAIR_LOCK' })
    const pair = await ownerPool().query<{
      version: number; in_at: string; out_at: string
    }>(
      `SELECT version,
              to_char(in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS in_at,
              to_char(out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') AS out_at
         FROM punch_pair WHERE id = $1`,
      [pairId],
    )
    if (!pair.rows[0]) throw new Error('missing pair for the re-pair lock test')
    const [startHour, startMinute] = pair.rows[0].in_at.split(':').map(Number)
    const shiftedStart = ((startHour! * 60 + startMinute! + 1) % (24 * 60))
    const replacementStart = `${String(Math.floor(shiftedStart / 60)).padStart(2, '0')}:${String(shiftedStart % 60).padStart(2, '0')}`
    new PayrollRunModule()

    const writeCtx: WriteContext & { legalEntityId: string } = {
      actorId: 'p5-fixture', actorRole: 'site_supervisor', realm: 'staff',
      requestId: 'G93-REPAIR-LOCK', legalEntityId: month.org.legalEntityId,
    }
    const scope: ScopeContext = {
      principal: {
        userAccountId: 'p5-fixture', realm: 'staff', roles: ['site_supervisor'],
        permissions: ['attendance.punch.manage'], legalEntityId: month.org.legalEntityId,
      },
      scopes: [
        { kind: 'legal_entity', ref: month.org.legalEntityId },
        { kind: 'department', ref: month.department.id },
        { kind: 'site', ref: month.org.siteId },
      ],
      asOf: DATE,
    }

    await ownerPool().query(
      `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
       VALUES ('p5-fixture', 'staff', 'p5-fixture', 'P5 fixture actor', 'active', 'p5-fixture')
       ON CONFLICT (id) DO NOTHING`,
    )
    await withTransaction((tx) => enqueueClassificationRequestScopes(tx, [{
      scopeKind: 'contract', scopeRef: month.contract.id, period: '2026-05',
    }], {
      sourceKind: 'manual', sourceRef: 'G93-REPAIR-LOCK', actorId: writeCtx.actorId,
      legalEntityId: month.org.legalEntityId,
    }))

    let writerBackendPid = 0
    let writeHookReached!: () => void
    const writeHookReady = new Promise<void>((resolve) => { writeHookReached = resolve })
    writeGate = new Promise<void>((resolve) => { releaseWriteHook = resolve })
    signalWriteHook = writeHookReached

    const repair = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      writerBackendPid = rows[0]?.pid ?? 0
      return replacePunchPair(pairId, {
        // Keep the original OUT punch and shorten the same segment by one minute. The new
        // start also avoids the one-manual-pair-per-person/day start-time uniqueness rule.
        segments: [{ in_at: replacementStart, out_at: pair.rows[0]!.out_at }],
        reason_code_id: reasonCodeId,
        note: null,
        expected_version: pair.rows[0]!.version,
      }, writeCtx, scope)
    })

    await writeHookReady
    const classificationDrain = drainClassificationRequests()
    const deadline = Date.now() + 5_000
    let classificationWaitedOnWriter = false
    while (Date.now() < deadline) {
      const { rows } = await ownerPool().query<{ classification_locked: boolean; blocked_by_writer: boolean }>(
        `SELECT
           NOT pg_try_advisory_xact_lock(hashtextextended(
             jsonb_build_array('classification_person', $2::text, $3::text)::text, 0)) AS classification_locked,
           EXISTS (
             SELECT 1 FROM pg_locks waiting
             JOIN pg_locks held
               ON held.locktype = 'transactionid'
              AND held.transactionid = waiting.transactionid
              AND held.granted
              AND held.pid = $1
            WHERE waiting.pid <> $1 AND NOT waiting.granted
           ) AS blocked_by_writer`,
        [writerBackendPid, month.org.legalEntityId, month.person.id],
      )
      if (rows[0]?.classification_locked && rows[0]?.blocked_by_writer) {
        classificationWaitedOnWriter = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(classificationWaitedOnWriter,
      'the durable drain must hold the classification lock while a separate backend waits on the re-pair transaction row')
      .toBe(true)

    // The writer is paused after changing the attendance row. The classifier owns the
    // classification lock and waits on that row; the production write hook must try, not
    // wait for, the classification lock so the writer can commit and release the classifier.
    signalWriteHook = null
    releaseWriteHook?.()
    writeGate = null
    const results = await Promise.allSettled([repair, classificationDrain])
    const resultSummary = results.map((result) => result.status === 'fulfilled'
      ? { status: result.status }
      : {
          status: result.status,
          error: result.reason instanceof Error ? result.reason.message : String(result.reason),
          code: typeof result.reason === 'object' && result.reason !== null && 'code' in result.reason
            ? result.reason.code
            : null,
          cause: result.reason instanceof Error && result.reason.cause instanceof Error
            ? result.reason.cause.message
            : null,
        })
    expect(results.map((result) => result.status), `both production paths must finish: ${JSON.stringify(resultSummary)}`)
      .toEqual(['fulfilled', 'fulfilled'])

    const retained = await ownerPool().query<{ payable_seconds: number; voided_by_reattribution: boolean }>(
      'SELECT payable_seconds, voided_by_reattribution FROM attendance_record WHERE id = $1',
      [attendance.id],
    )
    expect(retained.rows[0]?.payable_seconds).toBeGreaterThan(0)
    expect(retained.rows[0]?.voided_by_reattribution).toBe(false)
    const openConflict = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item
        WHERE kind = 'sick_leave_attendance_conflict' AND legal_entity_id = $1
          AND person_id = $2 AND subject_ref->>'entry_date' = $3 AND status <> 'resolved'`,
      [month.org.legalEntityId, month.person.id, DATE],
    )
    expect(openConflict.rows).toEqual([{ status: 'open' }])
    expect(leave.id).toBeTruthy()
    targetRecordId = null
  })
})
