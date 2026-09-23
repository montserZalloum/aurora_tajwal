import type { Tx } from '../../../platform/db/tx.js'

/**
 * The billing-line one-price indexes are contract-period invariants, even when two
 * requests use different scopes.  Every writer that can race a run takes this same
 * transaction lock (P7-T09 delta C3/C6/C18).
 */
export async function lockBillingContractPeriod(
  tx: Tx,
  legalEntityId: string,
  commercialContractId: string,
  period: string,
): Promise<void> {
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
    [`billing:${legalEntityId}:${commercialContractId}:${period}`],
  )
}
