import type {
  ClassificationRunScopeKind,
  ClassificationRunTriggerKind,
  RunClassificationResponse,
} from '@tajwal/contracts'
import type { PgBoss } from 'pg-boss'
import type { WriteContext } from '../../platform/db/repository.js'
import {
  buildClassificationRunner,
  type ClassificationRunnerPort,
  type PeriodLockShape,
} from './runner.js'

/**
 * P4-T09 — the pg-boss surface for the asynchronous `POST /classification/run`
 * (spec §4: «pg-boss job; `Idempotency-Key`»; tasks.md calls runner.ts «the pg-boss job
 * + synchronous reclassify»).
 *
 * THE BODY AND THE REGISTRATION, in phase-3's split: the run itself is
 * `runner.runWithTrigger`, and this file only says how a queued job reaches it. The
 * WORKER is registered by the application bootstrap (`registerClassificationRunJob`,
 * following `platform/jobs/partition-maintenance.schedule.ts`); the ENQUEUE seam is
 * T10's controller — a `POST /classification/run` sends this payload after resolving
 * the session principal. No controller, no SSE and no HTTP contract lives here.
 *
 * THE PAYLOAD CARRIES THE ACTOR. A pg-boss job runs with no session, so the principal
 * the run is attributed to (`triggered_by` and the audit actor) travels on the job; a
 * job that reconstructed an actor would be a run nobody is accountable for.
 */

/** pg-boss queue name for an asynchronous classification run. */
export const CLASSIFICATION_RUN_QUEUE = 'classification-run'

/** The job payload `POST /classification/run` enqueues for the worker. */
export type ClassificationRunJobData = {
  trigger_kind: ClassificationRunTriggerKind
  scope_kind: ClassificationRunScopeKind
  scope_ref: string
  period: string
  actor_id: string
  actor_role: string
  realm: 'staff' | 'external'
  request_id: string
  legal_entity_id?: string
  reason?: string
}

/** The phase-4 honest default until phase 5 registers the `accounting_period` lock. */
const NEVER_LOCKED: PeriodLockShape = { isLocked: async () => false }

/** Executes one queued run through the same runner the synchronous paths use. */
export async function handleClassificationRunJob(
  data: ClassificationRunJobData,
  runner: ClassificationRunnerPort = buildClassificationRunner({ periodLock: NEVER_LOCKED }),
): Promise<RunClassificationResponse> {
  const ctx: WriteContext & { legalEntityId?: string } = {
    actorId: data.actor_id,
    actorRole: data.actor_role,
    realm: data.realm,
    requestId: data.request_id,
    ...(data.legal_entity_id === undefined ? {} : { legalEntityId: data.legal_entity_id }),
    ...(data.reason === undefined ? {} : { reason: data.reason }),
  }
  return runner.runWithTrigger(
    data.trigger_kind,
    { scopeKind: data.scope_kind, scopeRef: data.scope_ref, period: data.period },
    ctx,
  )
}

/**
 * Registers the classification-run queue and its worker on an already-started
 * `PgBoss`. Deliberately not invoked in this tree — constructing and starting the
 * process-wide instance is an application-bootstrap concern, exactly as
 * `registerPartitionMaintenance` documents.
 *
 * A later phase that has a real `PeriodLock` installs it process-wide with
 * `setPeriodLock` (`index.ts`), which is what the zero-argument
 * `createClassificationRunner()`, the trigger dispatcher and the attendance write hook then
 * use. This worker still takes an explicit runner, so a bootstrap that wants that same
 * installed lock passes `createClassificationRunner()`; the phase-4 honest default stays
 * `NeverLocked`.
 */
export async function registerClassificationRunJob(
  boss: PgBoss,
  runner: ClassificationRunnerPort = buildClassificationRunner({ periodLock: NEVER_LOCKED }),
): Promise<void> {
  await boss.createQueue(CLASSIFICATION_RUN_QUEUE)
  await boss.work<ClassificationRunJobData>(CLASSIFICATION_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) {
      await handleClassificationRunJob(job.data, runner)
    }
  })
}
