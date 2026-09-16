import { ownerPool } from './owner-pool.js'

/**
 * The seed's last step: mark every refreshed (contract, period) pair as consumed for the
 * classification consumer (P4-FIX-12c, spec §2.9).
 *
 * WHY THE SEED NEEDS THIS. `pnpm db:seed` never boots Nest, so no `drainRefreshQueue` hook
 * runs while it works. Phase 2 generates the yearly plans, assignments and flips through the
 * ordinary writers, and 0201's five triggers enqueue every touched (contract, period) pair —
 * so after a seed the queue holds the whole seeded estate outstanding for the classification
 * consumer. The first roster edit in the running app would then find that backlog and
 * reclassify months of history inside one operator's request, attributed to whoever clicked.
 *
 * So the seed says the same thing the migration's backfill says for a deployed database: as
 * of the end of the seed, this consumer has seen the queue. `consumed_generation` takes each
 * queue row's own generation, so a pair already at generation N reads as served — not
 * outstanding the moment the consumption row exists — and a re-seed that re-dirties a pair
 * (bumping its generation) advances the mark with `GREATEST`, exactly as
 * `markRefreshConsumed` does. A pair dirtied AFTER the seed is outstanding again and is
 * classified by the next roster write, which is the point.
 *
 * The seeded months are classified by an explicit `POST /classification/run` — the gate's own
 * item 1 — never by a drain. `gates/p4/dev-seed-historical-witnesses.spec.ts` pins
 * `classification_run = 0` after a seed; this step is what keeps that true.
 */
export async function markSeedRefreshConsumedForClassification(): Promise<number> {
  const { rowCount } = await ownerPool().query(
    `INSERT INTO rostering_refresh_consumption
       (employment_contract_id, period, consumer, consumed_generation)
     SELECT q.employment_contract_id, q.period, 'classification', q.generation
       FROM rostering_projection_refresh_queue q
     ON CONFLICT (employment_contract_id, period, consumer) DO UPDATE
       SET consumed_generation = GREATEST(
             rostering_refresh_consumption.consumed_generation,
             EXCLUDED.consumed_generation
           )`,
  )
  return rowCount ?? 0
}
