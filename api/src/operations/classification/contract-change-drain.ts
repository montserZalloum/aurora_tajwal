import type { ContractChangeEvent } from '../../kernel/identity/contract-change-hooks.js'
import { drainRefreshQueue } from '../rostering/projections/drain.js'
import { createClassificationTriggerDispatcher } from './index.js'
import { NoActiveRuleSetError } from './runner.js'

/**
 * Classification freshness (30 Sep 2026) — consume roster generations before comparing the
 * contract's new classifier inputs. Then run only the affected contract × month slices. The
 * contract writer calls this on its own transaction, and the runner's period lock keeps
 * frozen days out of the reclassification.
 */
export async function drainContractChange(event: ContractChangeEvent): Promise<void> {
  const ctx = { ...event.ctx, legalEntityId: event.legalEntityId }
  await drainRefreshQueue(event.tx, ctx)

  const dispatcher = createClassificationTriggerDispatcher()
  for (const employmentContractId of [...event.contractIds].toSorted()) {
    try {
      await dispatcher.dispatch(
        {
          kind: 'contract_change',
          employmentContractId,
          fromDate: event.fromDate,
          toDate: event.toDate,
        },
        ctx,
      )
    } catch (error) {
      // Match the synchronous attendance and roster writers: a missing active rule set is a
      // configured classification gap, not a reason to lose the contract amendment.
      if (error instanceof NoActiveRuleSetError) continue
      throw error
    }
  }
}
