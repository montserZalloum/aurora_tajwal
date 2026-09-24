import { ulid } from 'ulid'
import type { ClassificationRequestRow } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import { appPool } from '../../platform/db/pool.js'
import { withTransaction, type Tx } from '../../platform/db/tx.js'
import { createClassificationRunnerPort } from './index.js'
import { NoActiveRuleSetError } from './runner.js'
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
  status, source_kind, source_ref, attempts, not_before,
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

type RequestSourceRefs = { source_ref: string | null; source_refs: string[] }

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

function requestScopeLockKey(row: Pick<ClassificationRequestRow, 'legal_entity_id' | 'scope_kind' | 'scope_ref' | 'period'>): string {
  return JSON.stringify([row.legal_entity_id, row.scope_kind, row.scope_ref, row.period])
}

async function lockRequestScope(tx: Tx, row: Pick<ClassificationRequestRow, 'legal_entity_id' | 'scope_kind' | 'scope_ref' | 'period'>): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [requestScopeLockKey(row)])
}

function mergedSourceRefs(current: RequestSourceRefs, retiring: RequestSourceRefs): string[] {
  return [...new Set([
    ...(current.source_ref ? [current.source_ref] : []),
    ...current.source_refs,
    ...(retiring.source_ref ? [retiring.source_ref] : []),
    ...retiring.source_refs,
  ])]
}

async function mergeIntoPending(tx: Tx, pendingId: string, current: RequestSourceRefs): Promise<void> {
  const { rows } = await tx.query<RequestSourceRefs>(
    `SELECT source_ref, source_refs FROM classification_request WHERE id = $1 FOR UPDATE`,
    [pendingId],
  )
  const sibling = rows[0]
  if (!sibling) throw new Error(`pending classification request ${pendingId} disappeared during merge`)
  const sourceRefs = mergedSourceRefs(sibling, current)
  await tx.query(
    `UPDATE classification_request
        SET source_ref = $2, source_refs = $3::text[]
      WHERE id = $1 AND status = 'pending'`,
    [pendingId, sibling.source_ref ?? sourceRefs[0] ?? null, sourceRefs],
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
  whenClassificationDrainIdle(): Promise<void>
} {
  let activeDrain: Promise<void> | null = null
  let requestedWhileDraining = false
  const runnerFactory = dependencies.runnerFactory ?? createClassificationRunnerPort
  const retryDelayMs = dependencies.retryDelayMs ?? ((attempt: number) => Math.min(30_000, 1000 * 2 ** (attempt - 1)))

  async function claim(): Promise<ClassificationRequestRow | null> {
    const { rows } = await appPool().query<DbClassificationRequestRow>(
      `UPDATE classification_request
          SET status = 'running', started_at = now(), finished_at = NULL,
              attempts = attempts + 1, not_before = NULL
        WHERE id = (
          SELECT id
            FROM classification_request
           WHERE status = 'pending'
             AND (not_before IS NULL OR not_before <= now())
           ORDER BY requested_at, id
           FOR UPDATE SKIP LOCKED
           LIMIT 1
        )
      RETURNING ${REQUEST_COLUMNS}`,
    )
    return rows[0] ? requestRowFromDb(rows[0]) : null
  }

  async function finishSuccess(row: ClassificationRequestRow, runId: string): Promise<void> {
    await appPool().query(
      `UPDATE classification_request
          SET status = 'complete', finished_at = now(), run_id = $2,
              last_error_code = NULL, last_error = NULL, not_before = NULL
        WHERE id = $1 AND status = 'running'`,
      [row.id, runId],
    )
    await afterClassificationRequestFinished(row)
  }

  async function finishNoRuleSet(row: ClassificationRequestRow, error: NoActiveRuleSetError): Promise<void> {
    await appPool().query(
      `UPDATE classification_request
          SET status = 'failed', finished_at = now(), not_before = NULL,
              last_error_code = 'no_active_rule_set', last_error = $2
        WHERE id = $1 AND status = 'running'`,
      [row.id, error.message],
    )
    await afterClassificationRequestFinished(row)
  }

  async function finishError(row: ClassificationRequestRow, error: unknown): Promise<void> {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000)
    const terminal = row.attempts >= 3
    const delayMs = Math.max(0, Math.trunc(retryDelayMs(row.attempts)))
    await withTransaction(async (tx) => {
      await lockRequestScope(tx, row)
      if (!terminal) {
        const pendingId = await findPendingSibling(tx, row)
        if (pendingId) {
          const { rows } = await tx.query<RequestSourceRefs>(
            `SELECT source_ref, source_refs FROM classification_request WHERE id = $1 FOR UPDATE`,
            [row.id],
          )
          const current = rows[0]
          if (!current) throw new Error(`running classification request ${row.id} lost its source refs`)
          await mergeIntoPending(tx, pendingId, current)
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
    await afterClassificationRequestFinished(row)
  }

  async function runOne(row: ClassificationRequestRow): Promise<void> {
    const ctx: WriteContext & { legalEntityId: string } = {
      actorId: 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: row.legal_entity_id,
    }

    try {
      const { run_id } = await runnerFactory().runWithTrigger(
        'import',
        { scopeKind: row.scope_kind, scopeRef: row.scope_ref, period: row.period },
        ctx,
      )
      await finishSuccess(row, run_id)
    } catch (error) {
      if (error instanceof NoActiveRuleSetError) {
        await finishNoRuleSet(row, error)
      } else {
        await finishError(row, error)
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
          await runOne(row)
        }
      } while (requestedWhileDraining)
    })().finally(() => {
      if (activeDrain === thisDrain) activeDrain = null
    })
    activeDrain = thisDrain
    return thisDrain
  }

  async function whenClassificationDrainIdle(): Promise<void> {
    while (activeDrain) await activeDrain
  }

  return { drainClassificationRequests, whenClassificationDrainIdle }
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
      const recovered = await withTransaction(async (tx): Promise<ClassificationRequestRow | null> => {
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

        const pendingId = await findPendingSibling(tx, row)
        if (pendingId) {
          const { rows: sourceRows } = await tx.query<RequestSourceRefs>(
            `SELECT source_ref, source_refs FROM classification_request WHERE id = $1 FOR UPDATE`,
            [row.id],
          )
          const current = sourceRows[0]
          if (!current) throw new Error(`running classification request ${row.id} lost its source refs`)
          await mergeIntoPending(tx, pendingId, current)
          await markMergedIntoPending(
            tx,
            row.id,
            pendingId,
            'Recovered after the worker stopped before completion.',
            true,
          )
          return requestRowFromDb(row)
        }

        await tx.query(
          `UPDATE classification_request
              SET status = 'pending', started_at = NULL, finished_at = NULL,
                  attempts = attempts + 1, not_before = now(),
                  last_error_code = 'stale_running',
                  last_error = 'Recovered after the worker stopped before completion.'
            WHERE id = $1 AND status = 'running'`,
          [row.id],
        )
        return requestRowFromDb(row)
      })
      if (recovered) await afterClassificationRequestFinished(recovered)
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
  let departmentId: string | null = null
  if (row.scope_kind === 'department') {
    departmentId = row.scope_ref
  } else {
    const { rows } = await appPool().query<{ department_id: string | null }>(
      `SELECT department_id FROM employment_contract
        WHERE id = $1 AND legal_entity_id = $2`,
      [row.scope_ref, row.legal_entity_id],
    )
    departmentId = rows[0]?.department_id ?? null
  }
  if (!departmentId) return
  await reconcileClassificationCoverage(
    { legalEntityId: row.legal_entity_id, departmentId, period: row.period },
    {
      actorId: 'system',
      actorRole: '',
      realm: 'staff',
      requestId: ulid(),
      legalEntityId: row.legal_entity_id,
    },
  )
}
