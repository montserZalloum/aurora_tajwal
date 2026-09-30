import type { ContractChangeEvent } from '../../kernel/identity/index.js'
import { drainRefreshQueue } from '../rostering/index.js'
import { createClassificationTriggerDispatcher } from './index.js'
import { NoActiveRuleSetError, isLockedPeriodError, isSubjectHalt } from './runner.js'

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
      // Match the synchronous attendance, holiday and authorisation writers: a missing rule
      // set, a subject halt or a frozen day is a classification gap the coverage sweep
      // surfaces and heals — never a reason to lose the contract amendment.
      if (
        error instanceof NoActiveRuleSetError ||
        isSubjectHalt(error) ||
        isLockedPeriodError(error)
      ) {
        continue
      }
      throw error
    }
  }
}
