import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createPdfExporter, createReportRunService } from '../../../src/surfaces/reporting/index.js'
import { reportingContext } from '../../fixtures/p8/reporting-world.js'
import { ownerPool } from '../../setup.js'
import { PERF_PAYROLL_PERIOD, seedPayrollPerfMonth, type PayrollPerfCohort } from '../seed-payroll.js'
import { ensurePerfActor, ensurePerfCatalog } from './seed-p8.js'

/**
 * P8 gate §4 / spec §7 — `Payslip statement PDF, one client | 456 slips | < 20 s`.
 *
 * The 456-contract cohort of `seedPayrollPerfMonth` (one department, one site, one client)
 * is priced by the real phase-5 run so the slips and their lines exist; the statement run
 * then stores the projected rows through the reporting pipeline, and the timed call is the
 * PDF exporter (R-13: Playwright over the print bundle, IBM Plex Sans Arabic embedded).
 */

const HEADCOUNT = 456
const BUDGET_MS = 20_000

const RUN_CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p8-t17-statement-perf',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p8-t17-statement-perf',
}

describe(`phase-8 gate §4 · payslip statement PDF, one client of ${HEADCOUNT} (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: PayrollPerfCohort
  let actorId: string

  beforeAll(async () => {
    await ensurePerfCatalog()
    actorId = await ensurePerfActor('P8PD')
    cohort = await seedPayrollPerfMonth({ headcount: HEADCOUNT, prefix: 'P8PD' })
  }, 900_000)

  it(`renders the statement PDF for ${HEADCOUNT} slips in under ${BUDGET_MS} ms`, async () => {
    const departmentId = cohort.departmentIds[0]
    if (!departmentId) throw new Error('statement perf cohort has no department')
    const { run_id: payrollRunId } = await createPayrollRunService().start(
      { department_id: departmentId, year_month: PERF_PAYROLL_PERIOD, version_kind: 'payment' },
      { ...RUN_CTX, legalEntityId: cohort.legalEntityId },
    )
    const { rows: slips } = await ownerPool().query<{ slips: string }>(
      `SELECT count(*)::text AS slips FROM payslip
        WHERE payroll_run_id = $1 AND legal_entity_id = $2`, [payrollRunId, cohort.legalEntityId],
    )
    expect(Number(slips[0]?.slips), 'one statement per priced contract').toBe(HEADCOUNT)

    const ctx = reportingContext(actorId, cohort.legalEntityId)
    const runs = createReportRunService()
    const { run_id: runId } = await runs.enqueue(
      { key: 'payslip_statement', params: { period: PERF_PAYROLL_PERIOD }, exports: [] },
      ctx,
    )
    await runs.drainReportRuns()
    const run = await runs.get(runId, ctx)
    expect(run.status, `statement run was ${run.status} (${run.error ?? 'no error'})`).toBe('succeeded')
    expect(run.row_count).toBeGreaterThanOrEqual(HEADCOUNT)

    const exporter = createPdfExporter()
    const started = performance.now()
    const bytes = await exporter.export(run, ctx)
    const elapsed = performance.now() - started

    // The budget is "456 slips", so the PDF must actually contain one statement slip per
    // contract. Each slip's table declares its own totals row, ending in «سطر راتب»; the
    // count over the poppler layout text is the gate's own logical-text tool (W2-23).
    const directory = mkdtempSync(join(tmpdir(), 'p8-statement-perf-'))
    const pdfPath = join(directory, 'statement.pdf')
    writeFileSync(pdfPath, bytes)
    const text = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' })
    rmSync(directory, { recursive: true, force: true })
    const renderedSlips = [...text.matchAll(/سطر راتب/g)].length

    console.log(`statement PDF: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} slips (${run.row_count} statement rows, ${renderedSlips} rendered slips, ${bytes.byteLength} bytes)`)

    expect(bytes.byteLength).toBeGreaterThan(0)
    expect(renderedSlips, 'one rendered statement slip per priced contract').toBe(HEADCOUNT)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
