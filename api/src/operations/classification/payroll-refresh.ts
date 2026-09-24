import {
  REFRESH_CONSUMERS,
  markRefreshConsumed,
  type RefreshPair,
} from '../rostering/index.js'
import { currentTx } from '../../platform/db/tx.js'

/**
 * PD-CLASSCOV's snapshot-pinned reclassification also serves the classification refresh
 * consumer (0405). Capture queue generations before the runner reads the roster, then
 * mark only those generations after successful classification. A concurrent later roster
 * write therefore remains outstanding under 0309's `queue.generation > consumed_generation`
 * rule, and a payroll rollback restores both the run and the consumer mark.
 */
export async function capturePayrollClassificationRefreshPairs(
  contractIds: readonly string[],
  periods: readonly string[],
): Promise<RefreshPair[]> {
  if (contractIds.length === 0 || periods.length === 0) return []
  const tx = currentTx()
  if (!tx) throw new Error('classification refresh capture requires payroll start transaction')
  const { rows } = await tx.query<RefreshPair>(
    `SELECT q.employment_contract_id, q.period, q.generation
       FROM rostering_projection_refresh_queue q
      WHERE q.employment_contract_id = ANY($1::text[])
        AND q.period = ANY($2::text[])
        AND q.generation > COALESCE(
          (SELECT c.consumed_generation
             FROM rostering_refresh_consumption c
            WHERE c.employment_contract_id = q.employment_contract_id
              AND c.period = q.period
              AND c.consumer = $3),
          0
        )
      ORDER BY q.employment_contract_id, q.period`,
    [contractIds, periods, REFRESH_CONSUMERS.classification],
  )
  return rows
}

export async function markPayrollClassificationRefreshPairsConsumed(
  pairs: readonly RefreshPair[],
): Promise<void> {
  if (pairs.length === 0) return
  const tx = currentTx()
  if (!tx) throw new Error('classification refresh consumption requires payroll start transaction')
  await markRefreshConsumed(tx, REFRESH_CONSUMERS.classification, pairs)
}
