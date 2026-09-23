import type { ProfitabilityComputeRequest } from '@tajwal/contracts'
import type { PgBoss } from 'pg-boss'
import type { WriteContext } from '../../../platform/db/repository.js'
import { createProfitabilityServiceImpl } from './service.js'

/** The pg-boss queue used by the profitability worker seam. */
export const PROFITABILITY_QUEUE = 'billing-profitability'

export type ProfitabilityJobData = ProfitabilityComputeRequest & {
  actor_id: string
  actor_role: string
  realm: 'staff' | 'external'
  request_id: string
  legal_entity_id?: string
}

function contextFor(data: ProfitabilityJobData): WriteContext & { legalEntityId?: string } {
  return {
    actorId: data.actor_id,
    actorRole: data.actor_role,
    realm: data.realm,
    requestId: data.request_id,
    ...(data.legal_entity_id === undefined ? {} : { legalEntityId: data.legal_entity_id }),
  }
}

export function createProfitabilityComputeJobHandler() {
  return {
    async handle(data: ProfitabilityJobData): Promise<void> {
      await createProfitabilityServiceImpl().compute(data, contextFor(data))
    },
  }
}

/** Registration is kept separate from bootstrap, following the payroll job seam. */
export async function registerProfitabilityJob(boss: PgBoss): Promise<void> {
  await boss.createQueue(PROFITABILITY_QUEUE)
  await boss.work<ProfitabilityJobData>(PROFITABILITY_QUEUE, async (jobs) => {
    for (const job of jobs) await createProfitabilityComputeJobHandler().handle(job.data)
  })
}
