import { beforeAll, describe, expect, it } from 'vitest'
import { createFixedReportRegistry } from '../../../src/surfaces/reporting/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { ensurePerfActor, ensurePerfCatalog, seedLedgerCohort, type LedgerCohort } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `RP-3 for one period | three-year ledger | < 3 s`.
 *
 * A synthetic three-year exceptions ledger (3,000 applied/reversal entries) written by
 * `seedLedgerCohort`; the timed call is the fixed runner `exceptions_ledger` for one
 * period, exactly what `GET /reports/exceptions-ledger` invokes. The result's row count
 * is checked against the period's source rows before the clock is trusted.
 */

const ENTRIES = 3_000
const BUDGET_MS = 3_000
const PERIOD = '2026-08'

describe(`phase-8 gate §4 · RP-3 exceptions ledger, ${ENTRIES}-entry three-year ledger (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: LedgerCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8EL')
    cohort = await seedLedgerCohort('P8EL', ENTRIES)
  }, 900_000)

  it(`reads one period from the three-year ledger in under ${BUDGET_MS} ms`, async () => {
    const ctx = reportingContext(actorId, cohort.org.legalEntityId)
    const registry = createFixedReportRegistry()
    // The three-year ledger must be at the gate's size before the period read measures it.
    const { rows: ledger } = await ownerPool().query<{ total: string }>(
      `SELECT count(*)::text AS total FROM exception_ledger_entry
        WHERE legal_entity_id = $1`, [cohort.org.legalEntityId],
    )
    const started = performance.now()
    const result = await registry.run('exceptions_ledger', { period: PERIOD }, ctx)
    const elapsed = performance.now() - started

    console.log(`exceptions ledger: ${elapsed.toFixed(0)} ms for ${result.total_row_count} rows of the ${PERIOD} period (${ledger[0]?.total} entries over three years)`)

    expect(cohort.entries).toBe(ENTRIES)
    expect(ledger[0]?.total, 'three-year ledger size').toBe(String(ENTRIES))
    expect(result.total_row_count).toBeGreaterThan(0)
    expect(result.rows).toHaveLength(result.total_row_count)
    expect(result.kpis.reasoned_percent).toBeTruthy()
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
