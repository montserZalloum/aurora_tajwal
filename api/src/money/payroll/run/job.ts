import type { PgBoss } from 'pg-boss'
import type { WriteContext } from '../../../platform/db/repository.js'
import { computeRun } from './compute.js'
import type { PayrollRunJobData } from '../index.js'

/**
 * P5-T05 — the pg-boss surface of an asynchronous payroll run (spec §2.1; the
 * `run.job.ts` precedent of phase 4). The worker calls the SAME `computeRun(runId)` the
 * synchronous route calls (PD-376), so the two paths cannot drift.
 *
 * `main.ts` registers no workers in this tree (phase 4's note: constructing and starting
 * the process-wide PgBoss is an application-bootstrap concern), so `registerPayrollRunJob`
 * is exported for the bootstrap that adds one; the route path is the one the specs drive.
 */

/** pg-boss queue name for an asynchronous payroll run (spec §2.1). */
export const PAYROLL_RUN_QUEUE = 'payroll-run'

export function contextFor(data: PayrollRunJobData): WriteContext & { legalEntityId?: string } {
  return {
    actorId: data.actor_id,
    actorRole: data.actor_role,
    realm: data.realm,
    requestId: data.request_id,
    ...(data.legal_entity_id === undefined ? {} : { legalEntityId: data.legal_entity_id }),
  }
}

export function createPayrollComputeJobHandler() {
  return {
    async handle(data: PayrollRunJobData): Promise<void> {
      await computeRun(data.run_id, contextFor(data))
    },
  }
}

/** Registers the queue and its worker on an already-started `PgBoss`. */
export async function registerPayrollRunJob(boss: PgBoss): Promise<void> {
  await boss.createQueue(PAYROLL_RUN_QUEUE)
  await boss.work<PayrollRunJobData>(PAYROLL_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) {
      await createPayrollComputeJobHandler().handle(job.data)
    }
  })
}
