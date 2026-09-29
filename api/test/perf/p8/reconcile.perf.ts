import { beforeAll, describe, expect, it } from 'vitest'
import { createOpeningBalanceReconciliationService } from '../../../src/surfaces/migration/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { ensurePerfActor, ensurePerfCatalog, seedOpeningCohort, type OpeningCohort } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `Reconciliation | 650-person batch, all kinds | < 5 s`.
 *
 * A 650-person opening-balance batch with every plan kind (5,200 synthetic plans) and the
 * synthetic control-total sheet; the timed call is `reconcile()` itself, the same service
 * `POST /opening-balances/batches/{id}/reconcile` invokes. The returned control rows are
 * checked before the clock is trusted.
 */

const PERSONS = 650
const BUDGET_MS = 5_000

describe(`phase-8 gate §4 · opening-balance reconciliation, ${PERSONS}-person batch (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: OpeningCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8RC')
    cohort = await seedOpeningCohort('P8RC', PERSONS)
  }, 900_000)

  it(`reconciles ${PERSONS} persons across all kinds in under ${BUDGET_MS} ms`, async () => {
    const ctx = reportingContext(actorId, cohort.org.legalEntityId)
    // The gate dataset is a 650-person batch; prove the plans exist before trusting the clock.
    const { rows: stored } = await ownerPool().query<{ total: string }>(
      'SELECT count(*)::text AS total FROM opening_balance_plan WHERE batch_id = $1', [cohort.batchId],
    )
    const started = performance.now()
    const controls = await createOpeningBalanceReconciliationService().reconcile(cohort.batchId, ctx)
    const elapsed = performance.now() - started

    const computed = controls.filter((control) => control.system_value !== null).length
    console.log(
      `reconcile: ${elapsed.toFixed(0)} ms for ${cohort.planCount} plans / ${PERSONS} persons ` +
        `(${stored[0]?.total} stored plans, ${controls.length} control rows, ${computed} computed)`,
    )

    expect(cohort.planCount).toBe(PERSONS * 8)
    expect(stored[0]?.total, 'plans reconciled in the batch').toBe(String(cohort.planCount))
    expect(controls.length).toBeGreaterThan(0)
    expect(computed).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
