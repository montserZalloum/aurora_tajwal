import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { createLeaveRequestService } from '../../../src/money/payroll/index.js'
import { runComputeInline } from '../../../src/money/payroll/run/compute.js'
import {
  reconcileSickLeaveAttendanceConflicts,
  SICK_LEAVE_ATTENDANCE_CONFLICT,
} from '../../../src/money/payroll/sick-leave-attendance-conflict.js'
import { lockPersonSegments, recheckQueueItems } from '../../../src/operations/attendance/index.js'
import { manualPair } from '../../../src/operations/attendance/ingestion/punches.service.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { withTransaction, type Tx } from '../../../src/platform/db/tx.js'
import { ammanInstant } from '../../fixtures/corpus/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedLookupsFixture } from '../../fixtures/p1/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../../fixtures/p3/index.js'
import {
  seedLeaveBalanceFixture,
  seedContractAllowanceFixture,
  seedLeaveRequestFixture,
  seedLeaveTypesFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedAccountingPeriodFixture,
  seedPayrollRunFixture,
  seedPayCycleFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const ORIGINAL_APPROVER: WriteContext = {
  actorId: 'GDP-CORRECT-CONCURRENCY-ORIGINAL-APPROVER',
  actorRole: 'hr',
  realm: 'staff',
  requestId: 'GDP-CORRECT-CONCURRENCY-ORIGINAL-APPROVAL',
}

const FROM = '2026-05-12'
const RETAINED = '2026-05-13'

type Month = Awaited<ReturnType<typeof seedPayrollMonthFixture>>
type AgentHttpResponse = { status: number; text: string; body: Record<string, unknown> }

function correctionBody(reasonCodeId: string) {
  return {
    kind: 'replace' as const,
    ranges: [{ from_date: RETAINED, to_date: RETAINED }],
    reason_code_id: reasonCodeId,
    note: 'عمل الموظف في يوم الحضور المثبت',
  }
}

async function seedSickCorrectionScenario() {
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ('p5-fixture', 'staff', 'p5-fixture', 'P5 fixture actor', 'active', 'p5-fixture')
     ON CONFLICT (id) DO NOTHING`,
  )
  const types = await seedLeaveTypesFixture()
  if (!types.SICK) throw new Error('seedLeaveTypesFixture returned no SICK type')
  const leaveMonth = await seedPayrollMonthFixture({
    period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000', workedDays: [],
  })
  await seedLeaveBalanceFixture({
    personId: leaveMonth.person.id,
    leaveTypeId: types.SICK,
    asOf: '2026-05-01',
    openingDays: '14.00',
    anchor: '2026-01-01',
  })
  const request = await seedLeaveRequestFixture({
    personId: leaveMonth.person.id,
    contractId: leaveMonth.contract.id,
    leaveTypeId: types.SICK,
    from: FROM,
    to: RETAINED,
    days: '2.00',
    status: 'requested',
  })
  await createLeaveRequestService().decide(request.id, {
    note: null, document_key: null, condition_kind: null,
  }, { ...ORIGINAL_APPROVER, legalEntityId: leaveMonth.org.legalEntityId }, 'approve')

  const attendanceMonth = await seedPayrollMonthFixture({
    period: '2026-05', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000',
    workedDays: [12], personId: leaveMonth.person.id, org: leaveMonth.org,
    departmentId: leaveMonth.department.id, jobTitleId: leaveMonth.lookups.jobTitleIds[1],
  })
  const measured = await withTransaction((tx) => reconcileSickLeaveAttendanceConflicts(tx, {
    legalEntityId: leaveMonth.org.legalEntityId,
    personIds: [leaveMonth.person.id],
    fromDate: FROM,
    toDate: FROM,
  }))
  expect(measured.get(leaveMonth.person.id)?.map(({ entryDate }) => entryDate)).toEqual([FROM])

  const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
  return {
    leaveMonth,
    attendanceMonth,
    requestId: request.id,
    reasonCodeId,
  }
}

async function proposeCorrection(
  app: TestApp,
  scenario: Awaited<ReturnType<typeof seedSickCorrectionScenario>>,
) {
  const proposer = await app.asStaff()
  const response = await proposer.agent.post(`/api/leave-requests/${scenario.requestId}/corrections`)
    .send(correctionBody(scenario.reasonCodeId))
  expect(response.status, response.text).toBe(200)
  return { ...scenario, correctionId: response.body.correction.id as string, proposer }
}

async function seedT6Pair(month: Month) {
  const date = RETAINED
  const serial = `GDP-CORR-${month.person.id.slice(-12)}`
  const workCode = `GDP-CORR-WORK-${month.person.id.slice(-12)}`
  await ownerPool().query('UPDATE employment_contract SET device_work_code = $2 WHERE id = $1', [month.contract.id, workCode])
  const batch = await seedImportBatchFixture({ siteId: month.org.siteId, windowStart: date, windowEnd: date })
  const events = await seedPunchEventsFixture(batch.id, [
    {
      sourceRowNo: 1, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant(date, '08:00'),
      punchState: 'check_in', personId: month.person.id, resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier', entryDateProvisional: date, cleaningState: 'kept', workCode,
    },
    {
      sourceRowNo: 2, deviceSerial: serial, rawBadge: serial, punchedAt: ammanInstant(date, '16:00'),
      punchState: 'check_out', personId: month.person.id, resolutionStatus: 'resolved',
      resolutionReason: 'matched_identifier', entryDateProvisional: date, cleaningState: 'kept', workCode,
    },
  ], { deviceSiteId: month.org.siteId })
  if (events.events.length !== 2) throw new Error('expected resolved T-6 IN and OUT punches')

  const actorId = 'GDP-CORRECT-T6-WRITER'
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'p5-fixture') ON CONFLICT (id) DO NOTHING`,
    [actorId],
  )
  const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'GDP_CORRECT_T6_PAIR' })
  const writeContext: WriteContext & { legalEntityId: string } = {
    actorId, actorRole: 'site_supervisor', realm: 'staff', requestId: 'GDP-CORRECT-T6-WRITE',
    legalEntityId: month.org.legalEntityId,
  }
  const scope: ScopeContext = {
    principal: {
      userAccountId: actorId, realm: 'staff', roles: ['site_supervisor'],
      permissions: ['attendance.punch.manage'], legalEntityId: month.org.legalEntityId,
    },
    scopes: [
      { kind: 'legal_entity', ref: month.org.legalEntityId },
      { kind: 'department', ref: month.department.id },
      { kind: 'site', ref: month.org.siteId },
    ],
    asOf: date,
  }
  return {
    input: {
      in_event_id: events.events[0]!.id,
      out_event_id: events.events[1]!.id,
      reason_code_id: reasonCodeId,
      note: 'اختبار تسجيل حضور حقيقي في يوم الإجازة المحتفظ به',
    },
    writeContext,
    scope,
  }
}

async function blockedBackendPids(blockerPid: number, expected: number, timeoutMs = 5_000): Promise<number[]> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { rows } = await ownerPool().query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))
        ORDER BY pid`,
      [blockerPid],
    )
    const pids = rows.map(({ pid }) => Number(pid))
    if (pids.length >= expected) return pids
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`expected ${expected} distinct PostgreSQL backends blocked by ${blockerPid}`)
}

async function waitForBlockedBackend(blockerPid: number, timeoutMs = 5_000): Promise<number> {
  return (await blockedBackendPids(blockerPid, 1, timeoutMs))[0]!
}

async function waitForSpecificBlockedBackend(blockerPid: number, backendPid: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { rows } = await ownerPool().query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND pid = $2
          AND wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))`,
      [blockerPid, backendPid],
    )
    if (rows.length > 0) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`PostgreSQL backend ${backendPid} did not block on backend ${blockerPid}`)
}

async function withDeadline<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded the 10 second deadlock bound`)), 10_000)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function txPausedAfterQuery(
  tx: Tx,
  matches: (sql: string) => boolean,
  onPause: () => void,
  resume: Promise<void>,
): Tx {
  const originalQuery = tx.query.bind(tx)
  let paused = false
  const query = (async (...args: Parameters<Tx['query']>) => {
    const queryConfig: unknown = args[0]
    const sql = typeof queryConfig === 'string'
      ? queryConfig
      : (queryConfig as { text?: string } | null)?.text ?? ''
    const result = await originalQuery(...args)
    if (!paused && matches(sql)) {
      paused = true
      onPause()
      await resume
    }
    return result
  }) as Tx['query']
  return new Proxy(tx, {
    get(target, property, receiver) {
      if (property === 'query') return query
      return Reflect.get(target, property, receiver)
    },
  })
}

async function takePersonBlocker(personId: string): Promise<{ client: PoolClient; pid: number }> {
  const client = await ownerPool().connect()
  await client.query('BEGIN')
  const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `attendance-segment-arrival:${personId}`,
  ])
  return { client, pid: Number(rows[0]!.pid) }
}

describe('P-5 · approved leave correction real-connection concurrency', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  beforeEach(async () => {
    await seedPayrollRuleLayer()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('lets one of two proposals and one of two concurrent approvals win on separate database backends', async () => {
    const scenario = await seedSickCorrectionScenario()
    const proposerA = await app.asStaff()
    const proposerB = await app.asStaff()
    const blocker = await takePersonBlocker(scenario.leaveMonth.person.id)
    const proposalPromise = Promise.all([
      proposerA.agent.post(`/api/leave-requests/${scenario.requestId}/corrections`).send(correctionBody(scenario.reasonCodeId)),
      proposerB.agent.post(`/api/leave-requests/${scenario.requestId}/corrections`).send(correctionBody(scenario.reasonCodeId)),
    ])
    let proposalPids: number[]
    try {
      proposalPids = await blockedBackendPids(blocker.pid, 2)
    } catch (error) {
      await blocker.client.query('ROLLBACK').catch(() => {})
      await proposalPromise.catch(() => {})
      throw error
    }
    await blocker.client.query('COMMIT')
    blocker.client.release()
    const proposals = await withDeadline(proposalPromise, 'concurrent correction proposals')
    expect(new Set(proposalPids).size).toBe(2)
    expect(proposals.map(({ status }) => status).sort()).toEqual([200, 409])
    const created = proposals.find(({ status }) => status === 200)!
    const correctionId = created.body.correction.id as string
    const pendingCorrections = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM leave_correction WHERE original_leave_request_id = $1 AND status = 'proposed'`,
      [scenario.requestId],
    )
    expect(pendingCorrections.rows).toEqual([{ id: correctionId, status: 'proposed' }])

    const approverA = await app.asStaff()
    const approverB = await app.asStaff()
    const approvalBlocker = await takePersonBlocker(scenario.leaveMonth.person.id)
    const approvalPromise = Promise.all([
      approverA.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق' }),
      approverB.agent.post(`/api/leave-corrections/${correctionId}/approve`).send({ decision_note: 'تم التحقق' }),
    ])
    let approvalPids: number[]
    try {
      approvalPids = await blockedBackendPids(approvalBlocker.pid, 2)
    } catch (error) {
      await approvalBlocker.client.query('ROLLBACK').catch(() => {})
      await approvalPromise.catch(() => {})
      throw error
    }
    await approvalBlocker.client.query('COMMIT')
    approvalBlocker.client.release()
    const approvals = await withDeadline(approvalPromise, 'concurrent correction approvals')
    expect(new Set(approvalPids).size).toBe(2)
    expect(approvals.map(({ status }) => status).sort()).toEqual([200, 409])
    const loser = approvals.find(({ status }) => status === 409)!
    expect(loser.body.message_en).toContain('already been decided')

    const ledger = await ownerPool().query<{ count: string; taken: string }>(
      `SELECT count(*)::text AS count, COALESCE(sum(taken), 0)::text AS taken
         FROM leave_balance WHERE leave_correction_id = $1`,
      [correctionId],
    )
    const replacements = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM leave_request WHERE created_by_correction_id = $1 ORDER BY id`,
      [correctionId],
    )
    expect(ledger.rows).toEqual([{ count: '2', taken: '-1.00' }])
    expect(replacements.rows).toHaveLength(1)
    expect(replacements.rows[0]?.status).toBe('approved')
  })

  it('serializes correction approval against a real T-6 attendance write in both orderings without deadlock', async () => {
    const attendanceFirst = await proposeCorrection(app, await seedSickCorrectionScenario())
    const attendanceFirstPair = await seedT6Pair(attendanceFirst.attendanceMonth)
    const attendanceFirstApprover = await app.asStaff()
    let releaseWriter!: () => void
    const writerGate = new Promise<void>((resolve) => { releaseWriter = resolve })
    let writerPid = 0
    let writerReady!: () => void
    const writerIsReady = new Promise<void>((resolve) => { writerReady = resolve })
    const attendanceWriteFirst = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      await lockPersonSegments(tx, attendanceFirst.leaveMonth.person.id)
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      writerPid = Number(rows[0]!.pid)
      writerReady()
      await writerGate
      return manualPair(attendanceFirstPair.input, attendanceFirstPair.writeContext, attendanceFirstPair.scope)
    })
    await writerIsReady
    const refusedCorrection = attendanceFirstApprover.agent
      .post(`/api/leave-corrections/${attendanceFirst.correctionId}/approve`)
      .send({ decision_note: 'تمت مراجعة الحضور' })
    let refusedBackendPid = 0
    try {
      const observed = await Promise.race([
        waitForBlockedBackend(writerPid).then((pid) => ({ kind: 'blocked' as const, pid })),
        refusedCorrection.then((response) => ({ kind: 'response' as const, response })),
      ])
      if (observed.kind === 'response') {
        throw new Error(`correction did not wait for the attendance writer: ${observed.response.status} ${observed.response.text}`)
      }
      refusedBackendPid = observed.pid
    } finally {
      releaseWriter()
    }
    const [writeFirstPair, refused] = await withDeadline(
      Promise.all([attendanceWriteFirst, refusedCorrection]),
      'attendance-first correction race',
    )
    expect(refusedBackendPid).not.toBe(writerPid)
    const attendanceBeforeCorrection = await ownerPool().query<{
      id: string; employment_contract_id: string; payable_seconds: number; device_seconds: number; voided_by_reattribution: boolean
    }>(
      `SELECT id, employment_contract_id, payable_seconds, device_seconds, voided_by_reattribution
         FROM attendance_record WHERE person_id = $1 AND entry_date = $2::date`,
      [attendanceFirst.leaveMonth.person.id, RETAINED],
    )
    expect(attendanceBeforeCorrection.rows, 'T-6 must commit a live attendance record before correction validation').toHaveLength(1)
    expect(attendanceBeforeCorrection.rows[0]).toMatchObject({ voided_by_reattribution: false })
    expect(attendanceBeforeCorrection.rows[0]!.payable_seconds).toBeGreaterThan(0)
    expect(refused.status, refused.text).toBe(409)
    expect(refused.body.message_en).toContain('positive payroll attendance')
    expect(writeFirstPair).toBeTruthy()
    const retainedConflict = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE kind = $1 AND person_id = $2
         AND subject_ref->>'entry_date' = $3 AND status <> 'resolved'`,
      [SICK_LEAVE_ATTENDANCE_CONFLICT, attendanceFirst.leaveMonth.person.id, RETAINED],
    )
    expect(retainedConflict.rows).toEqual([{ status: 'open' }])

    const correctionFirst = await proposeCorrection(app, await seedSickCorrectionScenario())
    const correctionFirstPair = await seedT6Pair(correctionFirst.attendanceMonth)
    const correctionFirstApprover = await app.asStaff()
    const rowBlocker = await ownerPool().connect()
    await rowBlocker.query('BEGIN')
    const rowBlockerPidRows = await rowBlocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    const rowBlockerPid = Number(rowBlockerPidRows.rows[0]!.pid)
    await rowBlocker.query('SELECT id FROM leave_request WHERE id = $1 FOR UPDATE', [correctionFirst.requestId])
    const correctionCommitFirst = correctionFirstApprover.agent
      .post(`/api/leave-corrections/${correctionFirst.correctionId}/approve`)
      .send({ decision_note: 'تمت مراجعة الحضور' })
    let correctionBackendPid = 0
    try {
      const observed = await Promise.race([
        waitForBlockedBackend(rowBlockerPid).then((pid) => ({ kind: 'blocked' as const, pid })),
        correctionCommitFirst.then((response) => ({ kind: 'response' as const, response })),
      ])
      if (observed.kind === 'response') {
        throw new Error(`correction did not reach the held leave row: ${observed.response.status} ${observed.response.text}`)
      }
      correctionBackendPid = observed.pid
    } catch (error) {
      await rowBlocker.query('ROLLBACK').catch(() => {})
      rowBlocker.release()
      await correctionCommitFirst.catch(() => {})
      throw error
    }
    let t6BackendPid = 0
    let t6Started!: () => void
    const t6IsStarted = new Promise<void>((resolve) => { t6Started = resolve })
    const attendanceWriteSecond = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      t6BackendPid = Number(rows[0]!.pid)
      t6Started()
      return manualPair(correctionFirstPair.input, correctionFirstPair.writeContext, correctionFirstPair.scope)
    })
    await t6IsStarted
    try {
      await waitForSpecificBlockedBackend(correctionBackendPid, t6BackendPid)
    } catch (error) {
      await rowBlocker.query('ROLLBACK').catch(() => {})
      rowBlocker.release()
      await Promise.allSettled([correctionCommitFirst, attendanceWriteSecond])
      throw error
    }
    await rowBlocker.query('COMMIT')
    rowBlocker.release()
    const [approved, writeSecondPair] = await withDeadline(
      Promise.all([correctionCommitFirst, attendanceWriteSecond]),
      'correction-first attendance race',
    )
    expect(approved.status, approved.text).toBe(200)
    expect(writeSecondPair).toBeTruthy()
    const correctedRequest = await ownerPool().query<{ status: string }>(
      'SELECT status FROM leave_request WHERE id = $1', [correctionFirst.requestId],
    )
    expect(correctedRequest.rows).toEqual([{ status: 'superseded' }])
    const postCorrectionConflict = await ownerPool().query<{ status: string }>(
      `SELECT status FROM review_queue_item WHERE kind = $1 AND person_id = $2
         AND subject_ref->>'entry_date' = $3 AND status <> 'resolved'`,
      [SICK_LEAVE_ATTENDANCE_CONFLICT, correctionFirst.leaveMonth.person.id, RETAINED],
    )
    expect(postCorrectionConflict.rows).toEqual([{ status: 'open' }])
  })

  it('serializes correction approval against payroll start and compute in both orderings without deadlock', async () => {
    const correctionFirst = await proposeCorrection(app, await seedSickCorrectionScenario())
    const correctionFirstPeriod = await seedAccountingPeriodFixture({
      departmentId: correctionFirst.leaveMonth.department.id, yearMonth: '2026-05',
    })
    const correctionFirstOldRun = await seedPayrollRunFixture({
      accountingPeriodId: correctionFirstPeriod.id, versionKind: 'payment', status: 'completed',
    })
    const startSubjectKey = JSON.stringify([
      'payroll_start', 'month', correctionFirst.leaveMonth.department.id, '2026-05',
    ])
    const subjectBlocker = await ownerPool().connect()
    await subjectBlocker.query('BEGIN')
    const subjectBlockerPid = Number((await subjectBlocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid)
    await subjectBlocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [startSubjectKey])
    const payrollAgent = await app.asStaff()
    const payrollStart: Promise<AgentHttpResponse> = payrollAgent.agent
      .post('/api/payroll/runs')
      .set('Idempotency-Key', 'gdp-correct-correction-first-payroll')
      .send({ accounting_period_id: correctionFirstPeriod.id, version_kind: 'audit' })
      .then((response) => response)
    let correctionApproval: Promise<AgentHttpResponse> | null = null
    try {
      await waitForBlockedBackend(subjectBlockerPid)
      const approver = await app.asStaff()
      const approvalPromise: Promise<AgentHttpResponse> = approver.agent
        .post(`/api/leave-corrections/${correctionFirst.correctionId}/approve`)
        .send({ decision_note: 'تم التحقق من الحضور' })
        .then((response) => response)
      correctionApproval = approvalPromise
      const approved = await withDeadline(approvalPromise, 'correction while payroll start waits on subject')
      expect(approved.status, approved.text).toBe(200)
      const markedOldRun = await ownerPool().query<{ input_change_at: Date | null }>(
        'SELECT input_change_at FROM payroll_run WHERE id = $1', [correctionFirstOldRun.id],
      )
      expect(markedOldRun.rows[0]?.input_change_at).not.toBeNull()
      await subjectBlocker.query('COMMIT')
      const started = await withDeadline(payrollStart, 'payroll start after correction')
      expect(started.status, started.text).toBe(201)
      const freshRun = await ownerPool().query<{ status: string; input_change_at: Date | null }>(
        'SELECT status, input_change_at FROM payroll_run WHERE id = $1', [String(started.body.run_id)],
      )
      expect(freshRun.rows[0]?.input_change_at).toBeNull()
      const correctionEvents = await ownerPool().query<{ source_table: string; source_id: string; employment_contract_id: string }>(
        `SELECT source_table, source_id, employment_contract_id FROM payroll_run_input_change_event
          WHERE payroll_run_id = $1 ORDER BY employment_contract_id`, [correctionFirstOldRun.id],
      )
      expect(correctionEvents.rows).toEqual([
        correctionFirst.leaveMonth.contract.id,
        correctionFirst.attendanceMonth.contract.id,
      ].toSorted().map((employmentContractId) => ({
        source_table: 'leave_correction', source_id: correctionFirst.correctionId, employment_contract_id: employmentContractId,
      })))
    } finally {
      await subjectBlocker.query('ROLLBACK').catch(() => undefined)
      subjectBlocker.release()
      await payrollStart.catch(() => undefined)
      await correctionApproval?.catch(() => undefined)
    }

    const payrollFirst = await proposeCorrection(app, await seedSickCorrectionScenario())
    const existingMayPeriod = await ownerPool().query<{ id: string }>(
      `SELECT id FROM accounting_period WHERE department_id = $1 AND trim(year_month::text) = '2026-05'`,
      [payrollFirst.leaveMonth.department.id],
    )
    const payrollFirstPeriod = existingMayPeriod.rows[0]
      ?? await seedAccountingPeriodFixture({ departmentId: payrollFirst.leaveMonth.department.id, yearMonth: '2026-05' })
    const queuedRun = await seedPayrollRunFixture({
      accountingPeriodId: payrollFirstPeriod.id, versionKind: 'post_audit', status: 'queued',
    })
    const runRows = await ownerPool().query<{ computed_by: string; legal_entity_id: string }>(
      'SELECT computed_by, legal_entity_id FROM payroll_run WHERE id = $1', [queuedRun.id],
    )
    const computeContext: WriteContext & { legalEntityId: string } = {
      ...ORIGINAL_APPROVER,
      actorId: runRows.rows[0]!.computed_by,
      legalEntityId: runRows.rows[0]!.legal_entity_id,
    }
    const computeReached = deferred<void>()
    const resumeCompute = deferred<void>()
    let computePid = 0
    const compute = withTransaction(async (tx) => {
      await tx.query(`SET LOCAL lock_timeout = '5s'`)
      computePid = Number((await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid)
      const intercepted = txPausedAfterQuery(
        tx,
        (sql) => sql.includes('SELECT id FROM accounting_period WHERE id = $1 FOR UPDATE'),
        () => computeReached.resolve(),
        resumeCompute.promise,
      )
      await runComputeInline(intercepted, queuedRun.id, computeContext)
    })
    let payrollFirstApproval: Promise<AgentHttpResponse> | null = null
    try {
      await computeReached.promise
      const approver = await app.asStaff()
      const approvalPromise: Promise<AgentHttpResponse> = approver.agent
        .post(`/api/leave-corrections/${payrollFirst.correctionId}/approve`)
        .send({ decision_note: 'تم التحقق من الحضور' })
        .then((response) => response)
      payrollFirstApproval = approvalPromise
      const correctionPid = await waitForBlockedBackend(computePid)
      expect(correctionPid).toBeGreaterThan(0)
      resumeCompute.resolve()
      const [computed, approved] = await withDeadline(
        Promise.all([compute, approvalPromise]),
        'payroll-compute-first correction race',
      )
      expect(computed).toBeUndefined()
      expect(approved.status, approved.text).toBe(200)
      const staleRun = await ownerPool().query<{ input_change_at: Date | null }>(
        'SELECT input_change_at FROM payroll_run WHERE id = $1', [queuedRun.id],
      )
      expect(staleRun.rows[0]?.input_change_at).not.toBeNull()
      const events = await ownerPool().query<{ source_table: string; source_id: string; operation: string }>(
        `SELECT source_table, source_id, operation FROM payroll_run_input_change_event WHERE payroll_run_id = $1`,
        [queuedRun.id],
      )
      expect(events.rows).toHaveLength(2)
      expect(events.rows.every((event) => event.source_table === 'leave_correction'
        && event.source_id === payrollFirst.correctionId && event.operation === 'replace')).toBe(true)
    } finally {
      resumeCompute.resolve()
      await compute.catch(() => undefined)
      await payrollFirstApproval?.catch(() => undefined)
    }
  })

  it('serializes correction approval with an allowance write for a cycle crossing the previous month', async () => {
    await seedPayrollRuleLayer()
    const types = await seedLeaveTypesFixture()
    const month = await seedPayrollMonthFixture({
      period: '2026-04', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      workedDays: [], restWeekdays: [], classify: false,
    })
    await seedLeaveBalanceFixture({
      personId: month.person.id, leaveTypeId: types.SICK!, asOf: '2026-04-01', openingDays: '20.00', anchor: '2026-01-01',
    })
    const request = await seedLeaveRequestFixture({
      personId: month.person.id, contractId: month.contract.id, leaveTypeId: types.SICK!,
      from: '2026-04-30', to: '2026-05-13', days: '14.00', status: 'requested',
    })
    await createLeaveRequestService().decide(request.id, {
      note: null, document_key: null, condition_kind: null,
    }, { ...ORIGINAL_APPROVER, legalEntityId: month.org.legalEntityId })
    await seedPayrollMonthFixture({
      period: '2026-04', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '300.0000', workedDays: [30],
      personId: month.person.id, org: month.org, departmentId: month.department.id,
      jobTitleId: month.lookups.jobTitleIds[1], restWeekdays: [], classify: false,
    })
    const reasonCodeId = await seedReasonCode({ domain: 'leave_correction', code: 'employee_worked', requiresNote: true })
    const proposer = await app.asStaff()
    const proposal = await proposer.agent.post(`/api/leave-requests/${request.id}/corrections`).send({
      kind: 'replace', ranges: [{ from_date: '2026-05-01', to_date: '2026-05-13' }],
      reason_code_id: reasonCodeId, note: 'عمل الموظف في يوم الحضور المثبت',
    })
    expect(proposal.status, proposal.text).toBe(200)

    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-04' })
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-05' })
    const lookups = await seedLookupsFixture()
    const allowance = await seedContractAllowanceFixture({
      contractId: month.contract.id, allowanceTypeId: lookups.allowanceTypeIds[0]!, scope: 'general',
      amount: '50.0000', validFrom: '2026-04-28', validTo: '2026-05-15',
    })
    await seedPayCycleFixture({
      kind: 'free_date', periodStart: '2026-04-28', periodEnd: '2026-05-14',
      endMode: 'planned_editable', status: 'open', declaredStandardDayHours: 8,
      participants: [{ contractId: month.contract.id, personId: month.person.id, routing: 'direct' }],
    })

    const april = await ownerPool().query<{ id: string }>(
      `SELECT id FROM accounting_period WHERE department_id = $1 AND trim(year_month::text) = '2026-04'`,
      [month.department.id],
    )
    const resolvedSubjects = await ownerPool().query<{
      subject_kind: string; period_ref: string; accounting_period_id: string | null; subject_id: string
    }>(
      `SELECT * FROM payroll_input_change_resolve_subjects($1, $2::text[], $3::date, $4::date)`,
      [month.org.legalEntityId, [month.contract.id], '2026-04-30', '2026-05-13'],
    )
    expect(resolvedSubjects.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject_kind: 'accounting_period', period_ref: '2026-04', accounting_period_id: april.rows[0]!.id }),
      expect.objectContaining({ subject_kind: 'pay_cycle', period_ref: '2026-04' }),
      expect.objectContaining({ subject_kind: 'pay_cycle', period_ref: '2026-05' }),
    ]))
    const approver = await app.asStaff()
    const allowanceWrite = ownerPool().query('UPDATE contract_allowance SET amount = amount + 1 WHERE id = $1', [allowance.id])
    const approval = approver.agent.post(`/api/leave-corrections/${String(proposal.body.correction.id)}/approve`)
      .send({ decision_note: 'تم التحقق من الحضور' })
    const [allowanceResult, decided] = await withDeadline(
      Promise.all([allowanceWrite, approval]),
      'correction approval vs cross-month allowance write',
    )
    expect(allowanceResult.rowCount).toBe(1)
    expect([200, 503]).toContain(decided.status)
    if (decided.status === 503) expect(decided.body.details).toMatchObject({ retryable: true })
    const updated = await ownerPool().query<{ amount: string }>('SELECT amount::text FROM contract_allowance WHERE id = $1', [allowance.id])
    expect(updated.rows[0]?.amount).toBe('51.0000')
    const state = await ownerPool().query<{ correction_status: string; original_status: string; movement_count: string }>(
      `SELECT lc.status AS correction_status, lr.status AS original_status,
              (SELECT count(*)::text FROM leave_balance WHERE leave_correction_id = lc.id) AS movement_count
         FROM leave_correction lc JOIN leave_request lr ON lr.id = lc.original_leave_request_id
        WHERE lc.id = $1`, [proposal.body.correction.id],
    )
    if (decided.status === 200) {
      expect(state.rows).toHaveLength(1)
      expect(state.rows[0]).toMatchObject({ correction_status: 'approved', original_status: 'superseded' })
      expect(Number(state.rows[0]?.movement_count)).toBeGreaterThan(0)
    } else {
      expect(state.rows).toEqual([{ correction_status: 'proposed', original_status: 'approved', movement_count: '0' }])
    }
  })

  it('the same measured recheck used by the boot/hourly sweep recovers a committed correction with an open stale item', async () => {
    const scenario = await proposeCorrection(app, await seedSickCorrectionScenario())
    const item = await ownerPool().query<{ id: string; status: string }>(
      `SELECT id, status FROM review_queue_item WHERE kind = $1 AND person_id = $2
         AND subject_ref->>'entry_date' = $3 AND status <> 'resolved'`,
      [SICK_LEAVE_ATTENDANCE_CONFLICT, scenario.leaveMonth.person.id, FROM],
    )
    expect(item.rows).toHaveLength(1)

    const approver = await app.asStaff()
    const approved = await approver.agent.post(`/api/leave-corrections/${scenario.correctionId}/approve`)
      .send({ decision_note: 'تمت مراجعة الحضور' })
    expect(approved.status, approved.text).toBe(200)

    // Recreate the durable state left by a process that exited after the correction COMMIT
    // but before its request-local recheck. The boot/hourly sweep calls this same registry path.
    await ownerPool().query(
      `UPDATE review_queue_item
          SET status = 'open', resolution_kind = NULL, resolution_ref = NULL,
              resolution_note = NULL, resolved_by = NULL, resolved_at = NULL, updated_at = now()
        WHERE id = $1`,
      [item.rows[0]!.id],
    )
    const closedCount = await recheckQueueItems({
      kinds: [SICK_LEAVE_ATTENDANCE_CONFLICT],
      legalEntityId: scenario.leaveMonth.org.legalEntityId,
      personIds: [scenario.leaveMonth.person.id],
      period: '2026-05',
    })
    expect(closedCount).toBe(1)
    const recovered = await ownerPool().query<{ status: string; resolution_kind: string | null }>(
      'SELECT status, resolution_kind FROM review_queue_item WHERE id = $1', [item.rows[0]!.id],
    )
    expect(recovered.rows).toEqual([{ status: 'resolved', resolution_kind: 'condition_cleared' }])
  })
})
