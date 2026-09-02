import type { ContractService } from './index.js'
import { PgContractService } from './contract.service.js'

/**
 * P1-T06's factory, in its own file for the reason `kernel/org/org.factories.ts` exists:
 * `identity/index.ts` is the module's public API and three phase-1 lanes (T06 contracts,
 * T07 resolution and the cohort source, T08 merge) would otherwise each have to edit the
 * same factory block in the same working tree.
 */
export function createContractService(): ContractService {
  return new PgContractService()
}
