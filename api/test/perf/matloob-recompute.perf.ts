import { beforeAll, describe, expect, it } from 'vitest'
import { withTransaction } from '../../src/platform/db/tx.js'
import {
  generateFromCycle,
  refreshRosteringProjection,
  sliceYearlyPlan,
} from '../../src/operations/rostering/index.js'
import {
  PLAN_FROM,
  PLAN_TO,
  seedCycleFixture,
  seedShiftTypesFixture,
} from '../fixtures/p2/index.js'
import { PERF_HEADCOUNT, PERF_PERIOD, seedPerfCohort, type PerfCohort } from '../fixtures/p2/perf-shutdown-456.js'
import { ownerPool } from '../setup.js'

/**
 * Phase-2 gate §4 — the three performance budgets, measured rather than assumed.
 *
 * The first is the customer's own (PRD §7.1): «المطلوب recomputation after a flip,
 * 456-person cohort, one month, < 2 s». It is the interactive path behind R-6's confirm,
 * and it is the reason the refresh is ONE set-oriented SQL pass over
 * `pattern_day ∪ transition_day_override` with the special-period join, rather than a walk
 * in TypeScript. 456 people × 31 days is 14,136 day resolutions; a row-by-row loop that
 * issued one query per day would need each of them to come back in 140 microseconds.
 *
 * The other two are this plan's own sanity budgets, and they matter for a different
 * reason: R-2's generate dialog and R-4's slice button are both synchronous, and a
 * fifteen-second wait on either is a screen people stop using.
 *
 * NOTE ON RUNNING THIS. `gate.md` §4 says `pnpm perf -- p2`, but `pnpm perf` is
 * `vitest run --config vitest.perf.config.ts` with no filter plumbing and a positional
 * `p2` matches nothing. A bare `pnpm perf` picks this file up by its `.perf.ts` suffix,
 * which is the mechanism — the `@perf` tag CONVENTIONS §5 mentions appears in no test file
 * in this repository and never has.
 *
 * Excluded from `pnpm gate` (`vitest.config.ts` excludes `test/perf/**`) because these
 * measure wall-clock time, and a wall-clock assertion on every commit is flaky noise.
 * `test/perf-setup.ts` truncates ONCE, so this file seeds in `beforeAll`.
 */

const RECOMPUTE_BUDGET_MS = 2_000
const GENERATE_BUDGET_MS = 3_000
const SLICE_BUDGET_MS = 1_000

/** The eight Phosphate crews: three cycles at eight offsets (spec §6). */
const CREWS = [
  { cycle: 'fixedMorningId', offset: 0, code: 'A1' },
  { cycle: 'fixedMorningId', offset: 7, code: 'B1' },
  { cycle: 'fixedEveningId', offset: 0, code: 'A2' },
  { cycle: 'fixedEveningId', offset: 7, code: 'B2' },
  { cycle: 'flippingId', offset: 0, code: 'A3' },
  { cycle: 'flippingId', offset: 7, code: 'B4' },
  { cycle: 'flippingId', offset: 14, code: 'A4' },
  { cycle: 'flippingId', offset: 21, code: 'B3' },
] as const

describe('phase-2 gate §4 · performance', () => {
  let cohort: PerfCohort

  beforeAll(async () => {
    cohort = await seedPerfCohort()
  }, 600_000)

  it(`recomputes المطلوب for ${PERF_HEADCOUNT} contracts × one month in under ${RECOMPUTE_BUDGET_MS} ms`, async () => {
    // Warm the plan cache: the budget is the steady state a user meets after a confirm,
    // not the first query after a cold start.
    await withTransaction((tx) =>
      refreshRosteringProjection(tx, { contractIds: cohort.contractIds.slice(0, 8), periods: [PERF_PERIOD] }),
    )

    const started = performance.now()
    const written = await withTransaction((tx) =>
      refreshRosteringProjection(tx, { contractIds: cohort.contractIds, periods: [PERF_PERIOD] }),
    )
    const elapsed = performance.now() - started

    console.log(
      `المطلوب recompute: ${elapsed.toFixed(0)} ms for ${PERF_HEADCOUNT} contracts × ${PERF_PERIOD}`,
    )

    // THE DENOMINATOR, asserted before the timing. A refresh that got fast by recomputing
    // fewer contracts has not got fast — it has stopped doing its job, which is the same
    // reasoning phase 0's completeness budget carries about cohort counts.
    const { rows } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM rostering_projection WHERE period = $1',
      [PERF_PERIOD],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'one row per contract per face — a fast refresh that wrote fewer is not a fast refresh',
    ).toBe(PERF_HEADCOUNT * 2)
    expect(written, 'the refresh reports what it wrote').toBeGreaterThanOrEqual(PERF_HEADCOUNT)

    expect(elapsed).toBeLessThan(RECOMPUTE_BUDGET_MS)
  }, 300_000)

  it(`generates the 403-day plan for eight crews in under ${GENERATE_BUDGET_MS} ms`, async () => {
    const shifts = await seedShiftTypesFixture()
    const cycles = await seedCycleFixture({ siteId: cohort.siteId, shifts })

    const started = performance.now()
    for (const crew of CREWS) {
      await generate(cycles[crew.cycle], crew.offset, crew.code)
    }
    const elapsed = performance.now() - started

    console.log(`403-day plan × 8 crews: ${elapsed.toFixed(0)} ms`)

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day pd
         JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
        WHERE rp.code = ANY($1::text[])`,
      [CREWS.map((crew) => crew.code)],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'eight patterns × 403 days — a generator that produced nothing would be very fast',
    ).toBe(8 * 403)

    expect(elapsed).toBeLessThan(GENERATE_BUDGET_MS)
  }, 300_000)

  it(`cuts a year of monthly slices from one yearly plan in under ${SLICE_BUDGET_MS} ms`, async () => {
    const { rows: planRows } = await ownerPool().query<{ id: string }>(
      "SELECT id FROM roster_pattern WHERE code = 'A1' AND period_kind = 'yearly_plan' LIMIT 1",
    )
    const planId = planRows[0]?.id
    expect(planId, 'the yearly plan generated above must be here to slice').toBeTruthy()

    const months = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`)

    const started = performance.now()
    await slice(planId!, months)
    const elapsed = performance.now() - started

    console.log(`monthly slices × 12: ${elapsed.toFixed(0)} ms`)

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM roster_pattern
        WHERE sliced_from_pattern_id = $1 AND period_kind = 'monthly_slice'`,
      [planId],
    )
    expect(Number(rows[0]?.count ?? '0'), 'twelve slices, one per month of 2026').toBe(12)

    expect(elapsed).toBeLessThan(SLICE_BUDGET_MS)
  }, 300_000)
})

/**
 * Both calls go through the service layer rather than HTTP: this file measures the work,
 * and a supertest round trip would put an HTTP stack inside a two-second budget that is
 * meant to be about SQL. P2-T04 owns both.
 */
async function generate(cycleId: string, crewOffset: number, code: string): Promise<void> {
  await generateFromCycle({
    cycleId,
    from: PLAN_FROM,
    to: PLAN_TO,
    periodKind: 'yearly_plan',
    crewOffsets: [crewOffset],
    patternCodes: [code],
  })
}

async function slice(patternId: string, months: readonly string[]): Promise<void> {
  await sliceYearlyPlan({ patternId, months })
}
