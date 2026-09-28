import { beforeAll, describe, expect, it } from 'vitest'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { createReportRunService, createReportTemplateService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { ensurePerfActor, ensurePerfCatalog, seedPayslipCohort, type PayslipCohort } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `Excel export | 25,000 rows | < 30 s`.
 *
 * The same 25,000-row authored payslip report as `report-run.perf.ts`; the timed path is
 * `enqueue(exports: ['xlsx'])` → the drain's rows + Excel export phase (R-13). The stored
 * object is fetched back through the route's own `export()` and its ZIP signature checked,
 * so a fast run that wrote nothing fails the test.
 */

const HEADCOUNT = 25_000
const BUDGET_MS = 30_000
const PERIOD = '2026-07'

describe(`phase-8 gate §4 · Excel export, ${HEADCOUNT} rows (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: PayslipCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8XL')
    cohort = await seedPayslipCohort({ headcount: HEADCOUNT, period: PERIOD, prefix: 'P8XL' })
  }, 900_000)

  it(`exports ${HEADCOUNT} payslips to xlsx in under ${BUDGET_MS} ms`, async () => {
    const ctx = reportingContext(actorId, cohort.org.legalEntityId)
    const templates = createReportTemplateService()
    const definition = reportDefinitionSchema.parse({ columns: ['name', 'net'], totals: ['net'] })
    const template = await templates.create({ name_ar: 'تقرير رواتب أداء تصدير Excel', root: 'payslip', definition }, ctx)
    await templates.publish(template.id, ctx)

    const runs = createReportRunService()
    const started = performance.now()
    const { run_id: runId } = await runs.enqueue({ template_id: template.id, params: {}, exports: ['xlsx'] }, ctx)
    await runs.drainReportRuns()
    const elapsed = performance.now() - started

    const run = await runs.get(runId, ctx)
    const { bytes } = await runs.export(runId, 'xlsx', ctx)
    const { rows: stored } = await ownerPool().query<{ row_count: string }>(
      'SELECT count(*)::text AS row_count FROM report_run_row WHERE run_id = $1', [runId],
    )

    console.log(`excel export: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} rows (${bytes.byteLength} bytes; stored rows ${stored[0]?.row_count})`)

    expect(run.status, `run status was ${run.status} (${run.error ?? 'no error'})`).toBe('succeeded')
    expect(run.row_count).toBe(HEADCOUNT)
    expect(stored[0]?.row_count, 'rows actually stored for the export').toBe(String(HEADCOUNT))
    expect(Object.keys(run.export_errors)).toHaveLength(0)
    expect(run.export_keys?.xlsx).toBeTruthy()
    expect(bytes.byteLength).toBeGreaterThan(0)
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
