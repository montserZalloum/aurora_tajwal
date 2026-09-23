import type { PgBoss } from 'pg-boss'

import type { WriteContext } from '../../../platform/db/repository.js'
import { runBillingJob } from './service.js'

/** The queue name is kept beside the worker, matching payroll's run.job.ts idiom. */
export const BILLING_RUN_QUEUE = 'billing-run'

export type BillingRunJobData = {
  run_id: string
  request: unknown
  actor_id: string
  actor_role: string
  realm: 'staff' | 'external'
  request_id: string
  legal_entity_id?: string
}

export function contextFor(data: BillingRunJobData): WriteContext & { legalEntityId?: string } {
  return {
    actorId: data.actor_id,
    actorRole: data.actor_role,
    realm: data.realm,
    requestId: data.request_id,
    ...(data.legal_entity_id === undefined ? {} : { legalEntityId: data.legal_entity_id }),
  }
}

export function createBillingComputeJobHandler() {
  return {
    async handle(data: BillingRunJobData): Promise<void> {
      await runBillingJob({
        runId: data.run_id,
        request: data.request as never,
        context: contextFor(data),
      })
    },
  }
}

export async function registerBillingRunJob(boss: PgBoss): Promise<void> {
  await boss.createQueue(BILLING_RUN_QUEUE)
  await boss.work<BillingRunJobData>(BILLING_RUN_QUEUE, async (jobs) => {
    for (const job of jobs) await createBillingComputeJobHandler().handle(job.data)
  })
}

