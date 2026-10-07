import { ulid } from 'ulid'
import { PeriodClosed, PeriodProposed } from '@tajwal/contracts'
import type { ClassificationRequestRow, ClassificationRunTriggerKind } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { createPayableService } from '../attendance/index.js'
import type { ScopeContext } from '../../kernel/iam/index.js'
import { clientFinalAttendanceRecordIds } from '../../kernel/approval/index.js'
import {
  capturePayrollClassificationRefreshPairs,
  createClassificationRunsQueryService,
  createClassificationRunnerPort,
  markPayrollClassificationRefreshPairsConsumed,
} from './index.js'
import { publishClassificationRunEvent } from './run-events.js'
import { NoActiveRuleSetError, type ClassificationRunExecutionContext } from './runner.js'
import {
  reconcileClassificationCoverage,
  sweepClassificationCoverageGaps,
} from './coverage-reconcile.js'

/**
 * PD-542 — the in-process consumer of `classification_request`.
 *
 * There is no running pg-boss worker in this service. A module-level loop claims one row at
 * a time with `FOR UPDATE SKIP LOCKED`, so several API processes can share the table while
 * this process never starts two drain loops. Import/manual hooks schedule work with
 * `setImmediate`, outside the caller's request. The boot and interval sweep recover stale
 * `running` rows before draining them again.
 *
 * Under Vitest, `CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED=1` keeps background callbacks
 * away from worker pools that close at spec teardown. Tests exercise the same claim/run code
 * by awaiting `drainClassificationRequests()` (or an injected drainer from
 * `createClassificationRequestDrainer`).
 */

const REQUEST_COLUMNS = `id, legal_entity_id, scope_kind, scope_ref, period::text AS period,
  status, source_kind, source_kinds, source_ref, attempts, not_before,
  last_error_code, last_error, run_id, requested_by, requested_at,
  started_at, finished_at`

type DbClassificationRequestRow = Omit<
  ClassificationRequestRow,
  'not_before' | 'requested_at' | 'started_at' | 'finished_at'
> & {
  not_before: Date | null
  requested_at: Date
  started_at: Date | null
  finished_at: Date | null
}

type RequestSources = {
  source_kind: ClassificationRequestRow['source_kind']
  source_kinds: ClassificationRequestRow['source_kinds']
  source_ref: string | null
  source_refs: string[]
}

type DailySheetClassificationTarget = {
  legalEntityId: string
  departmentId: string
  date: string
}

type FailedRunAttempt = {
  runId: string
  classificationRequestId: string
  legalEntityId: string
  scopeKind: ClassificationRequestRow['scope_kind']
  scopeRef: string
  period: string
  triggerKind: ClassificationRunTriggerKind
  triggeredBy: string
  ruleSetId: string | null
  startedAt: string
}

function iso(value: Date | null): string | null {
  return value?.toISOString() ?? null
}

function requestRowFromDb(row: DbClassificationRequestRow): ClassificationRequestRow {
  return {
    ...row,
    not_before: iso(row.not_before),
    requested_at: row.requested_at.toISOString(),
    started_at: iso(row.started_at),
    finished_at: iso(row.finished_at),
  }
}

function triggerKindForRequest(row: ClassificationRequestRow): ClassificationRunTriggerKind {
  const sourceKinds = new Set([row.source_kind, ...row.source_kinds])
  return sourceKinds.has('rule_activation')
    ? 'rule_activation'
    : sourceKinds.has('sweep')
      ? 'sweep'
      : 'import'
}

function failedRunAttemptForRequest(
  row: ClassificationRequestRow,
  runId = ulid(),
  startedAt = row.started_at ?? new Date().toISOString(),
): FailedRunAttempt {
  return {
    runId,
    classificationRequestId: row.id,
    legalEntityId: row.legal_entity_id,
    scopeKind: row.scope_kind,
    scopeRef: row.scope_ref,
    period: row.period,
    triggerKind: triggerKindForRequest(row),
    triggeredBy: row.source_kind === 'rule_activation' || row.source_kinds.includes('rule_activation')
      ? row.requested_by ?? 'system'
      : 'system',
    ruleSetId: null,
    startedAt,
  }
}

async function recordFailedRun(attempt: FailedRunAttempt, error: string): Promise<void> {
  try {
    // The request error and retry state are committed first. A later run constraint or
    // database guard can fail this audit insert without erasing that durable retry decision.
    await withTransaction((tx) => tx.query(
      `INSERT INTO classification_run
         (id, legal_entity_id, scope_kind, scope_ref, period, trigger_kind, triggered_by,
          status, rule_set_id, classification_request_id, error, started_at, finished_at)
       VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, ''), 'failed', $8, $9, $10,
               $11::timestamptz, now())`,
      [
        attempt.runId,
        attempt.legalEntityId,
        attempt.scopeKind,
        attempt.scopeRef,
        attempt.period,
        attempt.triggerKind,
        attempt.triggeredBy,
        attempt.ruleSetId,
        attempt.classificationRequestId,
        error,
        attempt.startedAt,
      ],
    ))
  } catch (insertError) {
    reportBackgroundError(insertError, 'failed-run audit insert')
  }
}

async function committedCompleteRunForAttempt(attempt: FailedRunAttempt): Promise<string | null> {
  const { rows } = await appPool().query<{ id: string }>(
    `SELECT id FROM classification_run
      WHERE id = $1 AND classification_request_id = $2 AND status = 'complete'`,
    [attempt.runId, attempt.classificationRequestId],
  )
  return rows[0]?.id ?? null
}

async function ruleSetIdForAttempt(tx: Tx, legalEntityId: string, date: string): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM rule_set
      WHERE legal_entity_id = $1 AND kind = 'system' AND status IN ('active', 'superseded')
        AND effective_from <= $2::date AND (effective_to IS NULL OR $2::date < effective_to)
      LIMIT 1`,
    [legalEntityId, date],
  )
  return rows[0]?.id ?? null
}

function isFrozenPeriodRefusal(error: unknown): boolean {
  if (error instanceof PeriodProposed || error instanceof PeriodClosed) return true
  if (!error || typeof error !== 'object') return false
  const pgError = error as { code?: unknown; message?: unknown }
  return pgError.code === '23001' &&
    typeof pgError.message === 'string' && /\((?:proposed|closed)\)/i.test(pgError.message)
}

function requestScopeLockKey(row: Pick<ClassificationRequestRow, 'legal_entity_id' | 'scope_kind' | 'scope_ref' | 'period'>): string {
  return JSON.stringify([row.legal_entity_id, row.scope_kind, row.scope_ref, row.period])
}

async function lockRequestScope(tx: Tx, row: Pick<ClassificationRequestRow, 'legal_entity_id' | 'scope_kind' | 'scope_ref' | 'period'>): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [requestScopeLockKey(row)])
}

function mergedSourceRefs(current: RequestSources, retiring: RequestSources): string[] {
  return [...new Set([
    ...(current.source_ref ? [current.source_ref] : []),
    ...current.source_refs,
    ...(retiring.source_ref ? [retiring.source_ref] : []),
    ...retiring.source_refs,
  ])]
}

function mergedSourceKinds(current: RequestSources, retiring: RequestSources): ClassificationRequestRow['source_kinds'] {
  return [...new Set([
    current.source_kind,
    ...current.source_kinds,
    retiring.source_kind,
    ...retiring.source_kinds,
  ])]
}

async function mergeIntoPending(tx: Tx, pendingId: string, current: RequestSources): Promise<void> {
  const { rows } = await tx.query<RequestSources>(
    `SELECT source_kind, source_kinds, source_ref, source_refs
       FROM classification_request WHERE id = $1 FOR UPDATE`,
    [pendingId],
  )
  const sibling = rows[0]
  if (!sibling) throw new Error(`pending classification request ${pendingId} disappeared during merge`)
  const sourceRefs = mergedSourceRefs(sibling, current)
  const sourceKinds = mergedSourceKinds(sibling, current)
  await tx.query(
    `UPDATE classification_request
        SET source_ref = $2, source_refs = $3::text[], source_kinds = $4::text[]
      WHERE id = $1 AND status = 'pending'`,
    [pendingId, sibling.source_ref ?? sourceRefs[0] ?? null, sourceRefs, sourceKinds],
  )
}

async function findPendingSibling(
  tx: Tx,
  row: Pick<ClassificationRequestRow, 'id' | 'legal_entity_id' | 'scope_kind' | 'scope_ref' | 'period'>,
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM classification_request
      WHERE legal_entity_id = $1 AND scope_kind = $2 AND scope_ref = $3 AND period = $4
        AND status = 'pending' AND id <> $5
      ORDER BY requested_at, id
      LIMIT 1 FOR UPDATE`,
    [row.legal_entity_id, row.scope_kind, row.scope_ref, row.period, row.id],
  )
  return rows[0]?.id ?? null
}

async function markMergedIntoPending(
  tx: Tx,
  id: string,
  pendingId: string,
  errorMessage: string,
  incrementAttempts = false,
): Promise<void> {
  await tx.query(
    `UPDATE classification_request
        SET status = 'failed', finished_at = now(), not_before = NULL,
            attempts = attempts + $2::int,
            last_error_code = 'merged_into_pending', last_error = $3
      WHERE id = $1 AND status = 'running'`,
    [id, Number(incrementAttempts), `Request merged into pending request ${pendingId}. ${errorMessage}`.slice(0, 4000)],
  )
}

type ClassificationRunnerPort = ReturnType<typeof createClassificationRunnerPort>

export type ClassificationRequestDrainerDependencies = {
  /** Narrow runner-port seam for deterministic transient-error specs. */
  runnerFactory?: () => Pick<ClassificationRunnerPort, 'runWithTrigger'>
  /** Re-pay seam: failures here must be recorded even though no runner run is opened yet. */
  repayScope?: (tx: Tx, row: ClassificationRequestRow) => Promise<void>
  /** Retry delay in milliseconds; the default is exponential and capped at 30 seconds. */
  retryDelayMs?: (attempt: number) => number
}

/**
 * A separately constructible drainer is a test seam, not a global runner monkeypatch. The
 * production module uses exactly one instance below; each instance still serializes its own
 * loop, while PostgreSQL's row lock prevents two instances/processes claiming the same row.
 */
export function createClassificationRequestDrainer(
  dependencies: ClassificationRequestDrainerDependencies = {},
): {
  drainClassificationRequests(): Promise<void>
  drainClassificationRequestsForDailySheet(target: DailySheetClassificationTarget): Promise<void>
  whenClassificationDrainIdle(): Promise<void>
} {
  let activeDrain: Promise<void> | null = null
  let requestedWhileDraining = false
  const activeTargetedDrains = new Set<Promise<void>>()
  const activeRequestRuns = new Map<string, Promise<void>>()
  const runnerFactory = dependencies.runnerFactory ?? createClassificationRunnerPort
  const repayScope = dependencies.repayScope ?? repayActivationScope
  const retryDelayMs = dependencies.retryDelayMs ?? ((attempt: number) => Math.min(30_000, 1000 * 2 ** (attempt - 1)))

  function targetFilter(target?: DailySheetClassificationTarget): string {
    return target
      ? `AND cr.legal_entity_id = $1
         AND cr.period = to_char($3::date, 'YYYY-MM')
         AND (
           EXISTS (
             SELECT 1
               FROM attendance_record ar
              WHERE ar.legal_entity_id = cr.legal_entity_id
                AND ar.department_id = $2
                AND ar.entry_date = $3::date
                AND NOT ar.voided_by_reattribution
                AND (
                  (cr.scope_kind = 'legal_entity' AND cr.scope_ref = cr.legal_entity_id)
                  OR (cr.scope_kind = 'department' AND cr.scope_ref = ar.department_id)
                  OR (cr.scope_kind = 'site' AND cr.scope_ref = ar.site_id)
                  OR (cr.scope_kind = 'person' AND cr.scope_ref = ar.person_id)
                  OR (cr.scope_kind = 'contract' AND cr.scope_ref = ar.employment_contract_id)
                  OR (cr.scope_kind = 'record' AND cr.scope_ref = ar.id)
                )
           )
           OR (
             cr.scope_kind = 'contract'
             AND EXISTS (
               SELECT 1
                 FROM employment_contract ec
                WHERE ec.id = cr.scope_ref
                  AND ec.legal_entity_id = cr.legal_entity_id
                  AND ec.department_id = $2
                  AND ec.effective_from <= $3::date
                  AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
             )
           )
           OR (
             cr.scope_kind = 'department'
             AND EXISTS (
               SELECT 1
                 FROM attendance_record ar
                 JOIN employment_contract ec
                   ON ec.id = ar.employment_contract_id
                  AND ec.legal_entity_id = ar.legal_entity_id
                WHERE ar.legal_entity_id = cr.legal_entity_id
                  AND ar.department_id = cr.scope_ref
                  AND ar.entry_date = $3::date
                  AND NOT ar.voided_by_reattribution
                  AND ec.department_id = $2
                  AND ec.effective_from <= $3::date
                  AND (ec.effective_to IS NULL OR ec.effective_to > $3::date)
             )
           )
         )`
      : ''
  }

  async function claim(target?: DailySheetClassificationTarget): Promise<ClassificationRequestRow | null> {
    const { rows } = await appPool().query<DbClassificationRequestRow>(
      `UPDATE classification_request AS target
          SET status = 'running', started_at = now(), finished_at = NULL,
              attempts = attempts + 1, not_before = NULL
        WHERE target.id = (
          SELECT cr.id
            FROM classification_request cr
           WHERE cr.status = 'pending'
             AND (cr.not_before IS NULL OR cr.not_before <= now())
             ${targetFilter(target)}
           -- Work someone is waiting for (an import, a manual retry, an activation) before the
           -- sweep's background repairs, so a large self-healing backlog never delays it.
           ORDER BY CASE WHEN cr.source_kinds <@ ARRAY['sweep']::text[] THEN 1 ELSE 0 END,
                    cr.requested_at, cr.id
           FOR UPDATE SKIP LOCKED
           LIMIT 1
        )
      RETURNING ${REQUEST_COLUMNS}`,
      target ? [target.legalEntityId, target.departmentId, target.date] : [],
    )
    return rows[0] ? requestRowFromDb(rows[0]) : null
  }

  async function relevantRunningRequestIds(
    target: DailySheetClassificationTarget,
  ): Promise<Array<{ id: string; stale: boolean }>> {
    const staleMinutes = positiveEnvNumber('CLASSIFICATION_REQUEST_STALE_MINUTES', 30)
    const { rows } = await appPool().query<{ id: string; stale: boolean }>(
      `SELECT cr.id,
              cr.started_at < now() - ($4::double precision * interval '1 minute') AS stale
         FROM classification_request cr
        WHERE cr.status = 'running'
          ${targetFilter(target)}`,
      [target.legalEntityId, target.departmentId, target.date, staleMinutes],
    )
    return rows
  }

  async function runTracked(row: ClassificationRequestRow): Promise<void> {
    let resolveCompletion!: () => void
    const completion = new Promise<void>((resolve) => { resolveCompletion = resolve })
    activeRequestRuns.set(row.id, completion)
    try {
      await runOne(row)
    } finally {
      activeRequestRuns.delete(row.id)
      resolveCompletion()
    }
  }

  async function waitForRelevantRunningRequests(
    target: DailySheetClassificationTarget,
    deadline: number,
  ): Promise<'none' | 'again' | 'stop'> {
    const rows = await relevantRunningRequestIds(target)
    if (rows.length === 0) return 'none'
    // The sweep uses the same age threshold to recover abandoned workers. Do not pin a
    // sign, station act, batch, or replay behind a row that is already eligible for it.
    if (rows.some((row) => row.stale)) return 'stop'

    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) return 'stop'

    const locallyRunning = rows
      .map(({ id }) => activeRequestRuns.get(id))
      .filter((completion): completion is Promise<void> => completion !== undefined)
    const pollMs = Math.min(25, remainingMs)
    let pollTimer: ReturnType<typeof setTimeout> | undefined
    const poll = new Promise<void>((resolve) => { pollTimer = setTimeout(resolve, pollMs) })
    // A local run may never resolve after an uncertain commit lookup. Race its promise
    // against the same short deadline used for an external worker's durable status.
    try {
      await Promise.race([
        ...(locallyRunning.length > 0 ? [Promise.all(locallyRunning).then(() => undefined)] : []),
        poll,
      ])
    } finally {
      if (pollTimer) clearTimeout(pollTimer)
    }
    return 'again'
  }

  async function finishSuccess(row: ClassificationRequestRow, runId: string | null): Promise<void> {
    await appPool().query(
      `UPDATE classification_request
          SET status = 'complete', finished_at = now(), run_id = $2,
              last_error_code = NULL, last_error = NULL, not_before = NULL
        WHERE id = $1 AND status = 'running'`,
      [row.id, runId],
    )
    await afterClassificationRequestFinished(row)
  }

  async function finishNoRuleSet(
    row: ClassificationRequestRow,
    error: NoActiveRuleSetError,
    attempt: FailedRunAttempt,
  ): Promise<void> {
    const message = error.message.slice(0, 4000)
    await appPool().query(
      `UPDATE classification_request
          SET status = 'failed', finished_at = now(), not_before = NULL,
              last_error_code = 'no_active_rule_set', last_error = $2
        WHERE id = $1 AND status = 'running'`,
      [row.id, message],
    )
    await recordFailedRun(attempt, message)
    await afterClassificationRequestFinished(row)
  }

  async function finishError(
    row: ClassificationRequestRow,
    error: unknown,
    attempt: FailedRunAttempt,
  ): Promise<void> {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000)
    const terminal = row.attempts >= 3
    const delayMs = Math.max(0, Math.trunc(retryDelayMs(row.attempts)))
    let requestError = message
    await withTransaction(async (tx) => {
      await lockRequestScope(tx, row)
      if (!terminal) {
        const pendingId = await findPendingSibling(tx, row)
        if (pendingId) {
          const { rows } = await tx.query<RequestSources>(
            `SELECT source_kind, source_kinds, source_ref, source_refs
               FROM classification_request WHERE id = $1 FOR UPDATE`,
            [row.id],
          )
          const current = rows[0]
          if (!current) throw new Error(`running classification request ${row.id} lost its source refs`)
          await mergeIntoPending(tx, pendingId, current)
          requestError = `Request merged into pending request ${pendingId}. ${message}`.slice(0, 4000)
          await markMergedIntoPending(tx, row.id, pendingId, message)
          return
        }
      }
      await tx.query(
        `UPDATE classification_request
            SET status = CASE WHEN $2::boolean THEN 'failed' ELSE 'pending' END,
                started_at = CASE WHEN $2::boolean THEN started_at ELSE NULL END,
                finished_at = CASE WHEN $2::boolean THEN now() ELSE NULL END,
                not_before = CASE WHEN $2::boolean THEN NULL
                                  ELSE now() + ($3::double precision * interval '1 millisecond') END,
                last_error_code = 'error', last_error = $4
          WHERE id = $1 AND status = 'running'`,
        [row.id, terminal, delayMs, message],
      )
    })
    await recordFailedRun(attempt, requestError)
    await afterClassificationRequestFinished(row)
  }

  async function runOne(row: ClassificationRequestRow): Promise<void> {
    const sourceKinds = new Set([row.source_kind, ...row.source_kinds])
    const ctx: WriteContext & { legalEntityId: string } = {
      actorId: sourceKinds.has('rule_activation') ? row.requested_by ?? 'system' : 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: row.legal_entity_id,
    }
    const scope: ScopeContext = {
      principal: {
        userAccountId: ctx.actorId,
        realm: 'staff',
        roles: [],
        permissions: [],
        legalEntityId: row.legal_entity_id,
      },
      scopes: [{ kind: 'legal_entity', ref: row.legal_entity_id }],
      asOf: `${row.period}-01`,
    }
    const triggerKind = triggerKindForRequest(row)
    const failureRun = failedRunAttemptForRequest(row)

    let result: { run_id: string } | null
    try {
      result = await withTransaction(async (tx) => {
        if (await requestScopeIsFrozen(tx, row)) return null
        publishClassificationRunEvent({
          phase: 'started',
          scopeKind: row.scope_kind,
          scopeRef: row.scope_ref,
          period: row.period,
        })
        const { rows: contractRows } = await tx.query<{ id: string }>(
          `SELECT DISTINCT ar.employment_contract_id AS id
             FROM attendance_record ar
             JOIN employment_contract ec ON ec.id = ar.employment_contract_id
            WHERE ec.legal_entity_id = $1
              AND to_char(ar.entry_date, 'YYYY-MM') = $2
              AND (($3::text = 'department' AND ar.department_id = $4)
                OR ($3::text = 'contract' AND ar.employment_contract_id = $4))
            ORDER BY ar.employment_contract_id`,
          [row.legal_entity_id, row.period, row.scope_kind, row.scope_ref],
        )
        const refreshPairs = await capturePayrollClassificationRefreshPairs(
          contractRows.map(({ id }) => id),
          [row.period],
        )
        const fromDate = await governedFromDate(tx, row)
        failureRun.ruleSetId = await ruleSetIdForAttempt(
          tx,
          row.legal_entity_id,
          fromDate ?? `${row.period}-01`,
        )
        // PD-563: rounding/grace are re-paid before classification whenever the rules may have
        // moved — an activation, or a sweep repair (which also heals an activation whose
        // request met a frozen month and was withdrawn later). Re-paying is idempotent: each
        // record resolves its rules by its own entry_date.
        if (sourceKinds.has('rule_activation') || sourceKinds.has('sweep')) {
          await repayScope(tx, row)
        }
        const run = await runnerFactory().runWithTrigger(
          triggerKind,
          {
            scopeKind: row.scope_kind,
            scopeRef: row.scope_ref,
            period: row.period,
            ...(fromDate === null ? {} : { fromDate }),
          },
          ctx,
          {
            runId: failureRun.runId,
            classificationRequestId: row.id,
            onRunInserted: ({ runId, ruleSetId, startedAt }) => {
              failureRun.runId = runId
              failureRun.ruleSetId = ruleSetId
              failureRun.startedAt = startedAt
            },
          } satisfies ClassificationRunExecutionContext,
        )
        await markPayrollClassificationRefreshPairsConsumed(refreshPairs)
        return run
      })
    } catch (error) {
      let committedRunId: string | null
      try {
        committedRunId = await committedCompleteRunForAttempt(failureRun)
      } catch (lookupError) {
        // A failed lookup cannot distinguish a rolled-back run from a COMMIT whose
        // acknowledgement was lost. Leave the request running for stale recovery to decide.
        reportBackgroundError(lookupError, 'classification run commit lookup')
        return
      }
      if (committedRunId) {
        try {
          await finishSuccess(row, committedRunId)
        } catch (finishError) {
          reportBackgroundError(finishError, 'classification request commit recovery')
        }
        return
      }
      if (isFrozenPeriodRefusal(error)) {
        // A period that becomes proposed/closed during the transaction is a designed skip,
        // the same as the preflight check; its rolled-back run is not a worker crash.
        await finishSuccess(row, null)
        return
      }
      if (error instanceof NoActiveRuleSetError) {
        await finishNoRuleSet(row, error, failureRun)
      } else {
        await finishError(row, error, failureRun)
      }
      return
    }

    try {
      await finishSuccess(row, result?.run_id ?? null)
    } catch (error) {
      // Classification committed with its complete run. A request-finalization or coverage
      // reporting problem must not turn that successful run into a second failed execution.
      reportBackgroundError(error, 'classification request success finish')
      return
    }
    if (result?.run_id) {
      try {
        const summary = await createClassificationRunsQueryService().get(scope, result.run_id)
        publishClassificationRunEvent({ phase: 'completed', runId: result.run_id, summary })
      } catch (error) {
        reportBackgroundError(error, 'classification run completion event')
      }
    }
  }

  async function drainClassificationRequests(): Promise<void> {
    if (activeDrain) {
      requestedWhileDraining = true
      return activeDrain
    }

    let thisDrain: Promise<void>
    thisDrain = (async () => {
      do {
        requestedWhileDraining = false
        while (true) {
          const row = await claim()
          if (!row) break
          await runTracked(row)
        }
      } while (requestedWhileDraining)
    })().finally(() => {
      if (activeDrain === thisDrain) activeDrain = null
    })
    activeDrain = thisDrain
    return thisDrain
  }

  async function drainClassificationRequestsForDailySheet(
    target: DailySheetClassificationTarget,
  ): Promise<void> {
    const deadline = Date.now() + targetedRunningWaitMs()
    let thisDrain: Promise<void>
    thisDrain = (async () => {
      while (true) {
        const running = await waitForRelevantRunningRequests(target, deadline)
        if (running === 'stop') return
        if (running === 'again') continue
        const row = await claim(target)
        if (row) {
          await runTracked(row)
          continue
        }
        // A background worker may have claimed a matching request between the first
        // running-row check and our claim. Recheck before considering the day drained.
        const claimedElsewhere = await waitForRelevantRunningRequests(target, deadline)
        if (claimedElsewhere === 'stop') return
        if (claimedElsewhere === 'again') continue
        return
      }
    })()
    activeTargetedDrains.add(thisDrain)
    try {
      await thisDrain
    } finally {
      activeTargetedDrains.delete(thisDrain)
    }
  }

  async function whenClassificationDrainIdle(): Promise<void> {
    while (activeDrain || activeTargetedDrains.size > 0) {
      const pending = [...activeTargetedDrains]
      if (activeDrain) pending.push(activeDrain)
      await Promise.all(pending)
    }
  }

  return {
    drainClassificationRequests,
    drainClassificationRequestsForDailySheet,
    whenClassificationDrainIdle,
  }
}

const productionDrainer = createClassificationRequestDrainer()
const scheduledDrains = new Set<Promise<void>>()
let sweepTimer: NodeJS.Timeout | undefined
let sweepInFlight: Promise<void> | null = null
let sweepStarted = false

/** Awaitable production queue drain; it resolves when no currently claimable row remains. */
export function drainClassificationRequests(): Promise<void> {
  return productionDrainer.drainClassificationRequests()
}

/** Refresh queued work that can change one department-day before readiness is evaluated. */
export async function drainClassificationRequestsForDailySheet(input: {
  legalEntityId: string
  departmentId: string
  date: string
}): Promise<void> {
  await productionDrainer.drainClassificationRequestsForDailySheet(input)
}

function autoDrainDisabled(): boolean {
  return process.env.CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED === '1'
}

function reportBackgroundError(error: unknown, operation: string): void {
  // eslint-disable-next-line no-console
  console.error(`classification request ${operation} failed`, error)
}

/**
 * Schedule one background drain outside the current HTTP handler. Exported for the manual
 * enqueue route, which already lives in classification and therefore has no attendance hook.
 */
export function scheduleClassificationRequestDrain(): void {
  if (autoDrainDisabled()) return

  let scheduled: Promise<void>
  scheduled = new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
    .then(() => productionDrainer.drainClassificationRequests())
    .catch((error: unknown) => reportBackgroundError(error, 'drain'))
    .finally(() => scheduledDrains.delete(scheduled))
  scheduledDrains.add(scheduled)
}

/**
 * Recover requests whose process died while running, then drain available work. The
 * interval is disabled with `CLASSIFICATION_REQUEST_SWEEP_MS=0`; the production module
 * still performs one boot sweep. Tests call this explicitly with automatic draining off.
 */
export function sweepClassificationRequests(): Promise<void> {
  if (sweepInFlight) return sweepInFlight
  let thisSweep: Promise<void>
  thisSweep = (async () => {
    const staleMinutes = positiveEnvNumber('CLASSIFICATION_REQUEST_STALE_MINUTES', 30)
    const { rows: staleRows } = await appPool().query<{
      id: string
      legal_entity_id: string
      scope_kind: ClassificationRequestRow['scope_kind']
      scope_ref: string
      period: string
    }>(
      `SELECT id, legal_entity_id, scope_kind, scope_ref, period::text AS period
         FROM classification_request
        WHERE status = 'running'
          AND started_at < now() - ($1::double precision * interval '1 minute')
        ORDER BY started_at, id`,
      [staleMinutes],
    )
    for (const candidate of staleRows) {
      const recovered = await withTransaction(async (tx): Promise<{
        request: ClassificationRequestRow
        attempt?: FailedRunAttempt
        error?: string
        completedRunId?: string
      } | null> => {
        await lockRequestScope(tx, candidate)
        const { rows } = await tx.query<DbClassificationRequestRow>(
          `SELECT ${REQUEST_COLUMNS}
             FROM classification_request
            WHERE id = $1 AND status = 'running'
              AND started_at < now() - ($2::double precision * interval '1 minute')
            FOR UPDATE`,
          [candidate.id, staleMinutes],
        )
        const row = rows[0]
        if (!row) return null
        const request = requestRowFromDb(row)
        const { rows: committedRuns } = await tx.query<{ id: string }>(
          `SELECT id FROM classification_run
            WHERE classification_request_id = $1 AND status = 'complete'
            ORDER BY started_at DESC, id DESC
            LIMIT 1`,
          [row.id],
        )
        const committedRunId = committedRuns[0]?.id
        if (committedRunId) {
          await tx.query(
            `UPDATE classification_request
                SET status = 'complete', run_id = $2, finished_at = now(), not_before = NULL,
                    last_error_code = NULL, last_error = NULL
              WHERE id = $1 AND status = 'running'`,
            [row.id, committedRunId],
          )
          return { request, completedRunId: committedRunId }
        }
        const attempt = failedRunAttemptForRequest(request)

        const pendingId = await findPendingSibling(tx, row)
        if (pendingId) {
          const { rows: sourceRows } = await tx.query<RequestSources>(
            `SELECT source_kind, source_kinds, source_ref, source_refs
               FROM classification_request WHERE id = $1 FOR UPDATE`,
            [row.id],
          )
          const current = sourceRows[0]
          if (!current) throw new Error(`running classification request ${row.id} lost its source refs`)
          await mergeIntoPending(tx, pendingId, current)
          const error = `Request merged into pending request ${pendingId}. worker_abandoned`.slice(0, 4000)
          await markMergedIntoPending(
            tx,
            row.id,
            pendingId,
            'worker_abandoned',
          )
          return { request: requestRowFromDb(row), attempt, error }
        }

        const terminal = request.attempts >= 3
        await tx.query(
          `UPDATE classification_request
              SET status = CASE WHEN $2::boolean THEN 'failed' ELSE 'pending' END,
                  started_at = CASE WHEN $2::boolean THEN started_at ELSE NULL END,
                  finished_at = CASE WHEN $2::boolean THEN now() ELSE NULL END,
                  not_before = CASE WHEN $2::boolean THEN NULL ELSE now() END,
                  last_error_code = 'stale_running',
                  last_error = 'worker_abandoned'
            WHERE id = $1 AND status = 'running'`,
          [row.id, terminal],
        )
        return { request: requestRowFromDb(row), attempt, error: 'worker_abandoned' }
      })
      if (recovered) {
        if (recovered.completedRunId) {
          await afterClassificationRequestFinished(recovered.request)
          continue
        }
        if (recovered.attempt && recovered.error) {
          await recordFailedRun(recovered.attempt, recovered.error)
        }
        await afterClassificationRequestFinished(recovered.request)
      }
    }
    await productionDrainer.drainClassificationRequests()
    await sweepClassificationCoverageGaps()
  })().finally(() => {
    if (sweepInFlight === thisSweep) sweepInFlight = null
  })
  sweepInFlight = thisSweep
  return thisSweep
}

/** Register the production boot sweep and periodic recovery timer once per process. */
export function startClassificationRequestDrain(): void {
  if (autoDrainDisabled() || sweepStarted) return
  sweepStarted = true
  if (!sweepTimer) {
    const intervalMs = envNumber('CLASSIFICATION_REQUEST_SWEEP_MS', 60_000)
    if (intervalMs > 0) {
      sweepTimer = setInterval(() => {
        void sweepClassificationRequests().catch((error: unknown) => reportBackgroundError(error, 'sweep'))
      }, intervalMs)
      sweepTimer.unref()
    }
  }
  void sweepClassificationRequests().catch((error: unknown) => reportBackgroundError(error, 'boot sweep'))
}

/** Deterministic wait for specs that explicitly drain or run the sweep. */
export async function whenClassificationDrainIdle(): Promise<void> {
  while (scheduledDrains.size > 0 || sweepInFlight) {
    await Promise.all([
      ...scheduledDrains,
      ...(sweepInFlight ? [sweepInFlight] : []),
      productionDrainer.whenClassificationDrainIdle(),
    ])
  }
  await productionDrainer.whenClassificationDrainIdle()
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function targetedRunningWaitMs(): number {
  const configuredMs = Math.trunc(envNumber('CLASSIFICATION_REQUEST_TARGETED_WAIT_MS', 5_000))
  return Math.min(10_000, Math.max(0, configuredMs))
}

function positiveEnvNumber(name: string, fallback: number): number {
  const value = envNumber(name, fallback)
  return value > 0 ? value : fallback
}

/**
 * PD-542 reconciles department coverage after the durable request state is updated. A
 * contract request uses its owning department; a legal-entity/site/person/record request
 * is left to the run finisher and bounded sweep, which can reconcile every affected
 * department without turning this one-row callback into a population scan.
 */
async function afterClassificationRequestFinished(row: ClassificationRequestRow): Promise<void> {
  await reconcileClassificationCoverage(
    {
      legalEntityId: row.legal_entity_id,
      ...(row.scope_kind === 'department'
        ? { departmentId: row.scope_ref }
        : { contractId: row.scope_ref }),
      period: row.period,
    },
    {
      actorId: 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: row.legal_entity_id,
    },
  )
}

/** A queued scope may become proposed or closed before its background worker claims it. */
async function requestScopeIsFrozen(tx: Tx, row: ClassificationRequestRow): Promise<boolean> {
  const departmentId = row.scope_kind === 'department'
    ? row.scope_ref
    : (await tx.query<{ department_id: string | null }>(
        `SELECT department_id FROM employment_contract
          WHERE id = $1 AND legal_entity_id = $2`,
        [row.scope_ref, row.legal_entity_id],
      )).rows[0]?.department_id ?? null
  if (departmentId === null) return false
  const { rows } = await tx.query<{ frozen: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM accounting_period ap
        WHERE ap.legal_entity_id = $1 AND ap.department_id = $2
          AND ap.year_month = $3 AND ap.status IN ('proposed', 'closed')
     ) AS frozen`,
    [row.legal_entity_id, departmentId, row.period],
  )
  return rows[0]?.frozen ?? false
}

/**
 * The first date of the request's month that a system rule set governs. The runner resolves the
 * run's rule set at its window start (`ruleSetDate`); a month whose first set starts mid-month
 * (an entity's first activation on the 16th) must start there, or the whole month fails with
 * NoActiveRuleSet although the days after the 16th are classifiable. `null` = the 1st is
 * governed (or nothing is — the runner then reports the real NoActiveRuleSet).
 */
async function governedFromDate(tx: Tx, row: ClassificationRequestRow): Promise<string | null> {
  const { rows } = await tx.query<{ from_date: string | null }>(
    `SELECT to_char(GREATEST(MIN(rs.effective_from), to_date($2 || '-01', 'YYYY-MM-DD')),
                    'YYYY-MM-DD') AS from_date
       FROM rule_set rs
      WHERE rs.legal_entity_id = $1 AND rs.kind = 'system'
        AND rs.status IN ('active', 'superseded')
        AND rs.effective_from <= (date_trunc('month', to_date($2 || '-01', 'YYYY-MM-DD'))
                                  + interval '1 month - 1 day')::date
        AND (rs.effective_to IS NULL OR rs.effective_to > to_date($2 || '-01', 'YYYY-MM-DD'))`,
    [row.legal_entity_id, row.period],
  )
  const fromDate = rows[0]?.from_date ?? null
  return fromDate === null || fromDate === `${row.period}-01` ? null : fromDate
}

/** PD-563, now in the request transaction: repay this scope before its rule-activation run. */
async function repayActivationScope(tx: Tx, row: ClassificationRequestRow): Promise<void> {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT ar.id
       FROM attendance_record ar
       JOIN employment_contract ec ON ec.id = ar.employment_contract_id
      WHERE ar.legal_entity_id = $1
        AND to_char(ar.entry_date, 'YYYY-MM') = $2
        AND (($3::text = 'department' AND ar.department_id = $4)
          OR ($3::text = 'contract' AND ec.id = $4))
        AND NOT EXISTS (
          SELECT 1 FROM accounting_period ap
           WHERE ap.legal_entity_id = ec.legal_entity_id
             AND ap.department_id IS NOT DISTINCT FROM ec.department_id
             AND ap.year_month = to_char(ar.entry_date, 'YYYY-MM')
             AND ap.status IN ('proposed', 'closed')
        )
      ORDER BY ar.entry_date, ar.id`,
    [row.legal_entity_id, row.period, row.scope_kind, row.scope_ref],
  )
  const clientFinal = await clientFinalAttendanceRecordIds(tx, rows.map(({ id }) => id))
  const payable = createPayableService()
  for (const record of rows) {
    if (clientFinal.has(record.id)) continue
    await payable.payable(record.id)
  }
}
