import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * Classification freshness (30 Sep 2026) — the contract writer owns the transaction and
 * declares only the contract-days it changed. Operations consumes this registry; identity
 * never imports classification or the operations layer.
 */
export type ContractChangeEvent = {
  tx: Tx
  ctx: WriteContext
  legalEntityId: string
  /** Contracts that still own attendance on or after `fromDate` after an amendment. */
  contractIds: readonly string[]
  fromDate: string
  /** Last affected attendance date, inclusive. */
  toDate: string
}

export const contractChangeHooks = createHookRegistry<ContractChangeEvent>('contract_change')
