import { beforeAll, describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler } from '../../src/money/payroll/index.js'
import { seedAccountingPeriodFixture, seedPayrollRunFixture } from '../fixtures/p5/index.js'
import { ownerPool } from '../setup.js'
import { seedPayrollPerfMonth, type PayrollPerfCohort } from './seed-payroll.js'

/**
 * P5-T28 — `gate.md` §4 / PRD §7.1's all-departments budget, MEASURED:
 *
 *   | Full payroll run, all departments | ~1,100 employees | < 5 min (background job with progress) |
 *
 * The dataset is the shared `seed-payroll.ts` cohort: ~1,100 contracts across three
 * departments, a May 2026 of attendance, each department classified ONCE. The runs go
 * through the WORKER PATH — `createPayrollComputeJobHandler().handle(job)` per department,
 * exactly what `registerPayrollRunJob` (`run/job.ts:38`) calls in `boss.work` (PD-376: the
 * worker and the synchronous route share `computeRun`). The run rows are seeded `queued`
 * first (the state `start()` leaves before it enqueues), so the measured span is the
 * compute the background job owns, not the HTTP `start` that production runs inline.
 *
 * `api/test/perf` runs no pg-boss instance (no perf file constructs one), so the handler
 * is invoked directly; the queue registration is a bootstrap concern the process does not
 * boot here. The call path is the worker's own.
 *
 * MEASURED (2026-09-17, solo lane, local PostgreSQL on `localhost:5433`,
 * `TEST_DATABASE_URL=…/tajwal_test_p5t28`): **22,679 ms** for 1,100 contracts — 1,100
 * slips, 2,934 lines, 0 halted — against the 300,000 ms budget; per department 7,930 /
 * 7,306 / 7,443 ms. `console.log` re-prints the figures on every run.
 */

const HEADCOUNT = 1_100
const DEPARTMENT_COUNT = 3
const BUDGET_MS = 300_000

const JOB_ACTOR = {
  actor_id: 'p5-t28-run-all',
  actor_role: 'system',
  realm: 'staff' as const,
  request_id: 'p5-t28-run-all',
}

describe(`phase-5 gate §4 · payroll run, ${DEPARTMENT_COUNT} departments of ~${Math.round(HEADCOUNT / DEPARTMENT_COUNT)} (< ${BUDGET_MS / 1000 / 60} min)`, () => {
  let cohort: PayrollPerfCohort
  let runIds: string[]

  beforeAll(async () => {
    cohort = await seedPayrollPerfMonth({
      headcount: HEADCOUNT,
      departmentCount: DEPARTMENT_COUNT,
      prefix: 'P5ALL',
    })
    // The runs the worker would find queued: one accounting period and one run per
    // department (the state `start()` leaves before `enqueue`).
    runIds = []
    for (const departmentId of cohort.departmentIds) {
      const period = await seedAccountingPeriodFixture({
        departmentId,
        yearMonth: cohort.period,
      })
      const run = await seedPayrollRunFixture({
        accountingPeriodId: period.id,
        versionKind: 'payment',
        status: 'queued',
      })
      runIds.push(run.id)
    }
  }, 900_000)

  it(`computes ${HEADCOUNT} contracts through the worker handler in under ${BUDGET_MS} ms`, async () => {
    const handler = createPayrollComputeJobHandler()
    const perDepartment: number[] = []

    const started = performance.now()
    for (const runId of runIds) {
      const departmentStarted = performance.now()
      await handler.handle({ run_id: runId, ...JOB_ACTOR, legal_entity_id: cohort.legalEntityId })
      perDepartment.push(performance.now() - departmentStarted)
    }
    const elapsed = performance.now() - started

    const { rows } = await ownerPool().query<{
      slips: string
      lines: string
      halted: string
      failed: string
      done: string
    }>(
      `SELECT
         (SELECT count(*) FROM payslip WHERE payroll_run_id = ANY($1::text[]))::text AS slips,
         (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
           WHERE p.payroll_run_id = ANY($1::text[]))::text AS lines,
         (SELECT count(*) FROM payslip WHERE payroll_run_id = ANY($1::text[]) AND status = 'halted')::text AS halted,
         (SELECT count(*) FROM payroll_run WHERE id = ANY($1::text[]) AND status = 'failed')::text AS failed,
         (SELECT coalesce(sum(progress_done), 0) FROM payroll_run WHERE id = ANY($1::text[]))::text AS done`,
      [runIds],
    )
    const counts = rows[0]!
    console.log(
      `payroll run all departments: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} contracts ` +
        `(${counts.slips} slips, ${counts.lines} lines, ${counts.halted} halted; ` +
        `per department ${perDepartment.map((ms) => ms.toFixed(0)).join(' / ')} ms)`,
    )

    // SHAPE FIRST. Every contract priced exactly once, no run failed, every run finished.
    expect(Number(counts.slips), 'one payslip per contract across every department').toBe(HEADCOUNT)
    expect(Number(counts.lines), 'every slip carries lines').toBeGreaterThanOrEqual(HEADCOUNT)
    expect(Number(counts.failed), 'no run failed').toBe(0)
    expect(Number(counts.done), 'every run states its contract count').toBe(HEADCOUNT)
    expect(Number(counts.halted), 'no contract halted in the seeded world').toBe(0)

    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 900_000)
})
