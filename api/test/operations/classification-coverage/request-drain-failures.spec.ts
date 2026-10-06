import { ulid } from 'ulid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool, truncateAll } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { inTransaction } from '../../../src/platform/db/tx.js'
import { PeriodProposed } from '@tajwal/contracts'
import {
  createClassificationRunsQueryService,
  createClassificationRunnerPort,
  readClassificationCoverage,
} from '../../../src/operations/classification/index.js'
import {
  createClassificationRequestDrainer,
  drainClassificationRequests,
  sweepClassificationRequests,
} from '../../../src/operations/classification/request-drain.js'

/**
 * PD-542 — the durable request row records missing rules, bounds ordinary retries,
 * recovers an abandoned claim, and gives specs an awaitable/testable drain without patching
 * module globals or closing an app while a background callback still owns its pool.
 */

type RequestState = {
  status: string
  attempts: number
  last_error_code: string | null
  last_error: string | null
  run_id: string | null
}

type RunAuditRow = {
  id: string
  classification_request_id: string | null
  trigger_kind: string
  scope_kind: string
  scope_ref: string
  period: string
  status: string
  rule_set_id: string | null
  error: string | null
  started_at: string
  finished_at: string | null
}

type RequestOptions = { notBeforeMinutes?: number }

async function insertRequest(
  departmentId: string,
  period = '2026-08',
  options: RequestOptions = {},
): Promise<string> {
  const { rows: entities } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default = true LIMIT 1',
  )
  const legalEntityId = entities[0]?.id
  if (!legalEntityId) throw new Error('test fixture has no default legal entity')
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO classification_request
       (id, legal_entity_id, scope_kind, scope_ref, period, status, source_kind,
        source_ref, source_refs, requested_by, not_before)
     VALUES ($1, $2, 'department', $3, $4, 'pending', 'import', $5, ARRAY[$5]::text[], NULL,
             CASE WHEN $6::int IS NULL THEN NULL ELSE now() + ($6::int * interval '1 minute') END)`,
    [id, legalEntityId, departmentId, period, `BATCH-${id}`, options.notBeforeMinutes ?? null],
  )
  return id
}

async function requestSources(id: string): Promise<{ source_ref: string | null; source_refs: string[] }> {
  const { rows } = await ownerPool().query<{ source_ref: string | null; source_refs: string[] }>(
    'SELECT source_ref, source_refs FROM classification_request WHERE id = $1',
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`missing classification_request ${id}`)
  return row
}

async function requestState(id: string): Promise<RequestState> {
  const { rows } = await ownerPool().query<RequestState>(
    `SELECT status, attempts, last_error_code, last_error, run_id
       FROM classification_request WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`missing classification_request ${id}`)
  return row
}

async function requestRuns(id: string): Promise<RunAuditRow[]> {
  const { rows } = await ownerPool().query<RunAuditRow>(
    `SELECT id, classification_request_id, trigger_kind, scope_kind, scope_ref, period,
            status, rule_set_id, error, started_at::text AS started_at, finished_at::text AS finished_at
       FROM classification_run
      WHERE classification_request_id = $1
      ORDER BY started_at, id`,
    [id],
  )
  return rows
}

async function drainMidTransactionPeriodRefusal(kind: 'domain' | 'pg') {
  await seedPayrollRuleLayer()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    workedDays: [4],
    restWeekdays: [],
    classify: false,
    // This spec isolates request-drain rollback behavior; it does not exercise the
    // attendance approval gate, so keep the seeded day outside an approval cycle.
    approvalState: 'unsigned',
  })
  const accountingPeriod = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: month.period,
    status: 'open',
  })
  const id = await insertRequest(month.department.id, month.period)
  let attemptedRunId = ''
  const drainer = createClassificationRequestDrainer({
    runnerFactory: () => ({
      runWithTrigger: async (...args: unknown[]) => {
        const [triggerKind, selection, ctx, execution] = args as [
          { toString(): string },
          { scopeKind: string; scopeRef: string; period: string },
          { legalEntityId: string; actorId: string },
          {
            runId?: string
            classificationRequestId?: string
            onRunInserted?: (run: { runId: string; ruleSetId: string; startedAt: string }) => void
          } | undefined,
        ]
        const runId = execution?.runId ?? ulid()
        attemptedRunId = runId
        const { rows: rules } = await ownerPool().query<{ id: string }>(
          `SELECT id FROM rule_set
            WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
          [ctx.legalEntityId],
        )
        const ruleSetId = rules[0]?.id
        if (!ruleSetId) throw new Error('test fixture has no active system rule set')
        const insertedRun = await inTransaction(async (tx) => {
          const inserted = await tx.query<{ started_at: string }>(
            `INSERT INTO classification_run
               (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by,
                status, rule_set_id, classification_request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'running', $8, $9)
             RETURNING started_at::text AS started_at`,
            [runId, ctx.legalEntityId, selection.scopeKind, selection.scopeRef, selection.period,
              String(triggerKind), ctx.actorId, ruleSetId, execution?.classificationRequestId ?? id],
          )
          await tx.query(
            `UPDATE accounting_period SET status = 'proposed', proposed_at = now() WHERE id = $1`,
            [accountingPeriod.id],
          )
          return inserted.rows[0]!
        })
        execution?.onRunInserted?.({ runId, ruleSetId, startedAt: insertedRun.started_at })
        if (kind === 'domain') {
          throw new PeriodProposed({ periodId: accountingPeriod.id, yearMonth: month.period })
        }
        throw Object.assign(
          new Error(
            `attendance_record touches accounting period ${month.period} (proposed) — ` +
              'withdraw the close proposal first',
          ),
          { code: '23001' },
        )
      },
    }),
    retryDelayMs: () => 60_000,
  })

  await drainer.drainClassificationRequests()

  const state = await requestState(id)
  const runs = await requestRuns(id)
  const dayRows = await ownerPool().query<{ count: number }>(
    `SELECT count(*)::int AS count FROM day_classification dc
      JOIN attendance_record ar ON ar.id = dc.attendance_record_id
     WHERE ar.employment_contract_id = $1 AND to_char(ar.entry_date, 'YYYY-MM') = $2`,
    [month.contract.id, month.period],
  )
  const coverage = await readClassificationCoverage({
    contractIds: [month.contract.id],
    from: `${month.period}-01`,
    to: `${month.period}-31`,
  })
  const { rows: periodRows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM accounting_period WHERE id = $1',
    [accountingPeriod.id],
  )
  return {
    attemptedRunId,
    state,
    runs,
    dayRows: dayRows.rows[0]?.count,
    refreshReasonCode: coverage.coverage.refresh_reason_code,
    periodStatus: periodRows[0]?.status,
  }
}

describe('classification request drainer failure handling', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  it.each(['proposed', 'closed'] as const)('keeps a %s-period skip out of failed-run audit', async (status) => {
    const org = await seedOrgFixture()
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: '2026-08',
      status,
    })
    const id = await insertRequest(org.openDepartmentId)

    await drainClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'complete', attempts: 1, last_error_code: null, last_error: null, run_id: null,
    })
    expect(await requestRuns(id)).toEqual([])
  })

  it.each([
    ['PeriodProposed', 'domain'],
    ['raw pg 23001 proposed-period refusal', 'pg'],
  ] as const)('treats a mid-transaction %s as a designed skip', async (_label, kind) => {
    const result = await drainMidTransactionPeriodRefusal(kind)

    expect(result).toMatchObject({
      state: { status: 'complete', attempts: 1, last_error_code: null, last_error: null, run_id: null },
      runs: [],
      dayRows: 0,
      periodStatus: 'open',
    })
    expect(result.attemptedRunId).toBeTruthy()
    expect(result.refreshReasonCode).not.toBe('request_failed')
  })

  afterAll(async () => {
    await truncateAll()
    await app?.close()
  })

  it('marks a missing active rule set failed without retrying', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)

    await drainClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'no_active_rule_set',
      run_id: null,
    })
  })

  it('retries a transient runner error and fails after the third attempt', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let calls = 0
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          calls += 1
          throw new Error('injected transient runner failure')
        },
      }),
      retryDelayMs: () => 0,
    })

    await drainer.drainClassificationRequests()
    await drainer.whenClassificationDrainIdle()

    expect(calls).toBe(3)
    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 3,
      last_error_code: 'error',
      last_error: 'injected transient runner failure',
      run_id: null,
    })
  })

  it('merges a retry collision into the pending sibling instead of escaping on the unique index', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let siblingId: string | undefined
    const drainer = createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          siblingId = await insertRequest(org.openDepartmentId, '2026-08', { notBeforeMinutes: 30 })
          throw new Error('injected transient runner failure')
        },
      }),
      retryDelayMs: () => 0,
    })

    await drainer.drainClassificationRequests()

    expect(siblingId).toBeTruthy()
    const recoveredRequest = await requestState(id)
    expect(recoveredRequest).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'merged_into_pending',
    })
    expect(await requestRuns(id)).toEqual([
      expect.objectContaining({
        status: 'failed',
        error: recoveredRequest.last_error,
        classification_request_id: id,
      }),
    ])
    expect(await requestState(siblingId!)).toMatchObject({ status: 'pending', attempts: 0 })
    expect(await requestSources(siblingId!)).toMatchObject({
      source_ref: `BATCH-${siblingId}`,
      source_refs: [`BATCH-${siblingId}`, `BATCH-${id}`],
    })
  })

  it('recovers a stale running row during the sweep and records the recovery attempt', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(`UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`)
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 1
        WHERE id = $1`,
      [id],
    )

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({ status: 'complete', attempts: 2, last_error_code: null })
    expect(await requestRuns(id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'failed', error: 'worker_abandoned', classification_request_id: id }),
      expect.objectContaining({ status: 'complete', classification_request_id: id }),
    ]))
  })

  it('completes stale request recovery when its linked run already committed', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01'
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
      [org.legalEntityId],
    )
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 1
        WHERE id = $1`,
      [id],
    )
    const { rows: rules } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM rule_set
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
      [org.legalEntityId],
    )
    const committedRunId = ulid()
    await ownerPool().query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, status,
          rule_set_id, classification_request_id, started_at, finished_at)
       VALUES ($1, $2, 'department', $3, '2026-08', 'import', 'complete', $4, $5,
               now() - interval '44 minutes', now() - interval '43 minutes')`,
      [committedRunId, org.legalEntityId, org.openDepartmentId, rules[0]!.id, id],
    )

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'complete', attempts: 1, last_error: null, run_id: committedRunId,
    })
    expect(await requestRuns(id)).toEqual([
      expect.objectContaining({ id: committedRunId, status: 'complete', classification_request_id: id }),
    ])
  })

  it('does not claim a fourth execution when the third attempt was abandoned', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01'
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
      [org.legalEntityId],
    )
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 3
        WHERE id = $1`,
      [id],
    )

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'failed', attempts: 3, last_error_code: 'stale_running', last_error: 'worker_abandoned',
    })
    expect(await requestRuns(id)).toEqual([
      expect.objectContaining({
        classification_request_id: id, status: 'failed', error: 'worker_abandoned',
      }),
    ])
  })

  it('merges a stale running collision without aborting recovery of the sweep', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET status = 'running', started_at = now() - interval '45 minutes', attempts = 1
        WHERE id = $1`,
      [id],
    )
    const siblingId = await insertRequest(org.openDepartmentId, '2026-08', { notBeforeMinutes: 30 })

    await sweepClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      last_error_code: 'merged_into_pending',
    })
    expect(await requestState(siblingId)).toMatchObject({ status: 'pending', attempts: 0 })
    expect(await requestSources(siblingId)).toMatchObject({
      source_ref: `BATCH-${siblingId}`,
      source_refs: [`BATCH-${siblingId}`, `BATCH-${id}`],
    })
  })

  it('records a rolled-back run failure, then retries with a new linked successful run', async () => {
    await seedPayrollRuleLayer()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      workedDays: [4, 5],
      restWeekdays: [],
    })
    const org = month.org
    const id = await insertRequest(month.department.id, month.period)
    const { rows: classifiedDays } = await ownerPool().query<{ id: string; computed_by_run_id: string }>(
      `SELECT dc.id, dc.computed_by_run_id
         FROM day_classification dc
         JOIN attendance_record ar ON ar.id = dc.attendance_record_id
        WHERE ar.employment_contract_id = $1 AND to_char(ar.entry_date, 'YYYY-MM') = $2
        ORDER BY ar.entry_date LIMIT 1`,
      [month.contract.id, month.period],
    )
    const originalDay = classifiedDays[0]
    if (!originalDay) throw new Error('payroll fixture has no classified day to roll back')
    const crashMessage = 'injected crash after run insertion'
    let calls = 0
    let crashedRunId = ''
    let partialWriteAttempted = false
    const drainer = createClassificationRequestDrainer({
      retryDelayMs: () => 60_000,
      runnerFactory: () => {
        calls += 1
        if (calls > 1) return createClassificationRunnerPort()
        return {
          runWithTrigger: async (...args: unknown[]) => {
            const [triggerKind, selection, ctx, execution] = args as [
              { toString(): string },
              { scopeKind: string; scopeRef: string; period: string },
              { legalEntityId: string; actorId: string },
              { runId?: string; classificationRequestId?: string; onRunInserted?: (run: { runId: string; ruleSetId: string; startedAt: string }) => void } | undefined,
            ]
            const runId = execution?.runId ?? ulid()
            crashedRunId = runId
            let runStartedAt = ''
            const { rows: rules } = await ownerPool().query<{ id: string }>(
              `SELECT id FROM rule_set
                WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active' LIMIT 1`,
              [ctx.legalEntityId],
            )
            const ruleSetId = rules[0]?.id
            if (!ruleSetId) throw new Error('test fixture has no active system rule set')
            await inTransaction(async (tx) => {
              const inserted = await tx.query<{ started_at: string }>(
                `INSERT INTO classification_run
                   (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by,
                    status, rule_set_id, classification_request_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'running', $8, $9)
                 RETURNING started_at::text AS started_at`,
                [runId, ctx.legalEntityId, selection.scopeKind, selection.scopeRef, selection.period,
                  String(triggerKind), ctx.actorId, ruleSetId, execution?.classificationRequestId ?? id],
              )
              runStartedAt = inserted.rows[0]!.started_at
              await tx.query(
                `UPDATE day_classification SET computed_by_run_id = $2 WHERE id = $1`,
                [originalDay.id, runId],
              )
              partialWriteAttempted = true
            })
            execution?.onRunInserted?.({ runId, ruleSetId, startedAt: runStartedAt })
            throw new Error(crashMessage)
          },
        }
      },
    })

    await drainer.drainClassificationRequests()

    const failedRequest = await requestState(id)
    const failedRows = await requestRuns(id)
    const failedRunDayCount = await ownerPool().query<{ count: number }>(
      'SELECT count(*)::int AS count FROM day_classification WHERE computed_by_run_id = $1',
      [crashedRunId],
    )
    const failedSummary = await createClassificationRunsQueryService().get({
      principal: {
        userAccountId: 'SYSTEM-CLASSIFICATION-FAILURE-SPEC',
        realm: 'staff',
        roles: [],
        permissions: [],
        legalEntityId: org.legalEntityId,
      },
      scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
      asOf: `${month.period}-01`,
    }, crashedRunId)
    const rolledBackDay = await ownerPool().query<{ computed_by_run_id: string }>(
      'SELECT computed_by_run_id FROM day_classification WHERE id = $1',
      [originalDay.id],
    )
    await ownerPool().query('UPDATE classification_request SET not_before = NULL WHERE id = $1', [id])
    await drainer.drainClassificationRequests()
    const completedRequest = await requestState(id)
    const completedRows = await requestRuns(id)
    const completedByRequestId = await ownerPool().query<{ id: string; status: string }>(
      'SELECT id, status FROM classification_run WHERE id = $1',
      [completedRequest.run_id],
    )

    expect({
      failedRequest,
      failedRows,
      failedSummary,
      partialWriteAttempted,
      failedRunDayCount: failedRunDayCount.rows[0]?.count,
      rolledBackComputedByRun: rolledBackDay.rows[0]?.computed_by_run_id,
      completedRequest,
      completedRows,
      completedByRequestId: completedByRequestId.rows[0],
    }).toMatchObject({
      failedRequest: {
        status: 'pending', attempts: 1, last_error: crashMessage, run_id: null,
      },
      failedRows: [{
        id: crashedRunId,
        classification_request_id: id,
        trigger_kind: 'import',
        scope_kind: 'department',
        scope_ref: month.department.id,
        period: month.period,
        status: 'failed',
        error: crashMessage,
        started_at: expect.any(String),
        finished_at: expect.any(String),
      }],
      failedSummary: {
        id: crashedRunId,
        classification_request_id: id,
        status: 'failed',
        error: crashMessage,
        rule_set_id: expect.any(String),
      },
      partialWriteAttempted: true,
      failedRunDayCount: 0,
      rolledBackComputedByRun: month.classificationRunId,
      completedRequest: { status: 'complete', attempts: 2, last_error: null },
      completedRows: [
        expect.objectContaining({ id: crashedRunId, status: 'failed', error: crashMessage }),
        expect.objectContaining({ status: 'complete', classification_request_id: id, error: null }),
      ],
      completedByRequestId: expect.objectContaining({ id: completedRequest.run_id, status: 'complete' }),
    })
    expect(completedRows.filter((run) => run.status === 'complete')).toHaveLength(1)
    expect(completedRequest.run_id).not.toBe(crashedRunId)
    expect(completedByRequestId.rows[0]?.id).not.toBe(crashedRunId)
  })

  it('records a re-pay failure even though the runner never inserts its run', async () => {
    const org = await seedOrgFixture()
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01'
        WHERE legal_entity_id = $1 AND kind = 'system' AND status = 'active'`,
      [org.legalEntityId],
    )
    const id = await insertRequest(org.openDepartmentId)
    await ownerPool().query(
      `UPDATE classification_request
          SET source_kind = 'rule_activation', source_kinds = ARRAY['rule_activation']::text[]
        WHERE id = $1`,
      [id],
    )
    const message = 'injected re-pay failure'
    const drainer = createClassificationRequestDrainer({
      retryDelayMs: () => 60_000,
      repayScope: async () => { throw new Error(message) },
      runnerFactory: () => ({ runWithTrigger: async () => { throw new Error('runner should not run') } }),
    })

    await drainer.drainClassificationRequests()

    expect(await requestState(id)).toMatchObject({
      status: 'pending', attempts: 1, last_error_code: 'error', last_error: message,
    })
    expect(await requestRuns(id)).toEqual([
      expect.objectContaining({
        classification_request_id: id,
        trigger_kind: 'rule_activation',
        status: 'failed',
        error: message,
        rule_set_id: expect.any(String),
        finished_at: expect.any(String),
      }),
    ])
  })

  it('two concurrent drain instances never run the same claimed row twice', async () => {
    const org = await seedOrgFixture()
    const id = await insertRequest(org.openDepartmentId)
    let calls = 0
    let announceStarted!: () => void
    let releaseRunner!: () => void
    const started = new Promise<void>((resolve) => { announceStarted = resolve })
    const blocked = new Promise<void>((resolve) => { releaseRunner = resolve })
    const createDrainer = () => createClassificationRequestDrainer({
      runnerFactory: () => ({
        runWithTrigger: async () => {
          calls += 1
          announceStarted()
          await blocked
          throw new Error('leave pending for the concurrent-claim assertion')
        },
      }),
      retryDelayMs: () => 60_000,
    })
    const firstDrainer = createDrainer()
    const secondDrainer = createDrainer()

    const first = firstDrainer.drainClassificationRequests()
    await started
    const second = secondDrainer.drainClassificationRequests()
    releaseRunner()
    await Promise.all([first, second])
    await Promise.all([firstDrainer.whenClassificationDrainIdle(), secondDrainer.whenClassificationDrainIdle()])

    expect(calls).toBe(1)
    expect(await requestState(id)).toMatchObject({ status: 'pending', attempts: 1, last_error_code: 'error' })
  })
})
