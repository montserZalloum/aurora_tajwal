import { beforeAll, describe, expect, it } from 'vitest'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { createReportRunService, createReportTemplateService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { ensurePerfActor, ensurePerfCatalog, seedPayslipCohort, type PayslipCohort } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `Authored report, first page with totals | 25,000 rows | < 10 s`.
 *
 * The dataset is 25,000 synthetic current payslips (one contract each) written by
 * `seedPayslipCohort`; the timed call is the route's own path — `enqueue` → the real
 * drain (`queryBuilder.run` + row storage + totals) → `rows(run, 1, 200)`. The response
 * is checked against a direct SQL SUM before the clock is trusted (CONVENTIONS §5).
 * `console.log` re-prints the figures on every run.
 */

const HEADCOUNT = 25_000
const BUDGET_MS = 10_000
const PERIOD = '2026-06'

describe(`phase-8 gate §4 · authored report first page, ${HEADCOUNT} rows (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: PayslipCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8RR')
    cohort = await seedPayslipCohort({ headcount: HEADCOUNT, period: PERIOD, prefix: 'P8RR' })
  }, 900_000)

  it(`runs and pages ${HEADCOUNT} payslips in under ${BUDGET_MS} ms`, async () => {
    const ctx = reportingContext(actorId, cohort.org.legalEntityId)
    const templates = createReportTemplateService()
    const definition = reportDefinitionSchema.parse({ columns: ['name', 'net'], totals: ['net'] })
    const template = await templates.create({ name_ar: 'تقرير رواتب أداء أول صفحة', root: 'payslip', definition }, ctx)
    await templates.publish(template.id, ctx)

    const runs = createReportRunService()
    const started = performance.now()
    const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: [] }, ctx)
    await runs.drainReportRuns()
    const page = await runs.rows(runId, 1, 200, ctx)
    const elapsed = performance.now() - started

    const run = await runs.get(runId, ctx)
    const { rows: source } = await ownerPool().query<{ value: string; row_count: string }>(
      `SELECT COALESCE(SUM(net), 0)::text AS value, count(*)::text AS row_count
         FROM payslip WHERE legal_entity_id = $1 AND period_ref = $2`,
      [cohort.org.legalEntityId, PERIOD],
    )
    const expected = source[0]!
    // The dataset the budget was measured over must actually exist: the run stores its rows,
    // not just a count (gate §4, 25,000 rows).
    const { rows: stored } = await ownerPool().query<{ row_count: string }>(
      'SELECT count(*)::text AS row_count FROM report_run_row WHERE run_id = $1', [runId],
    )

    console.log(`authored report first page: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} rows (run ${run.status}, row_count ${run.row_count}, stored rows ${stored[0]?.row_count})`)

    expect(run.status, `run status was ${run.status} (${run.error ?? 'no error'})`).toBe('succeeded')
    expect(run.row_count).toBe(HEADCOUNT)
    expect(stored[0]?.row_count, 'rows actually stored for the run').toBe(String(HEADCOUNT))
    expect(page.total_row_count).toBe(HEADCOUNT)
    expect(page.rows).toHaveLength(200)
    expect(page.totals.net).toEqual({ value: expected.value, row_count: HEADCOUNT })
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
