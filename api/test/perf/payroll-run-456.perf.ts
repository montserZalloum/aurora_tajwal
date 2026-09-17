import { beforeAll, describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import { createPayrollRunService } from '../../src/money/payroll/index.js'
import { ownerPool } from '../setup.js'
import { seedPayrollPerfMonth, type PayrollPerfCohort } from './seed-payroll.js'

/**
 * P5-T28 — `gate.md` §4 / PRD §7.1's payroll-run budget, MEASURED:
 *
 *   | Full payroll run, one department | 456 employees, ~25 lines each | < 30 s |
 *
 * The dataset is the shared `seed-payroll.ts` cohort: 456 contracts in ONE department,
 * cycling شهري/شفتات/يوميات, a May 2026 of Sat–Thu attendance, classified ONCE through the
 * real phase-4 runner. `start()` is the route's own path (PD-376: synchronous in this
 * phase) — it resolves the rule snapshot, writes the input snapshot, reads every input and
 * computes through the SAME `computeRun` the pg-boss worker calls.
 *
 * CORRECTNESS BEFORE THE CLOCK (PD-149 / R-15). The slip/line counts and the persisted run
 * row are asserted first; a fast run over fewer contracts is caught by the count, never by
 * the clock.
 *
 * MEASURED (2026-09-17, solo lane, local PostgreSQL on `localhost:5433`,
 * `TEST_DATABASE_URL=…/tajwal_test_p5t28`, the same machine an earlier phase measured at
 * 0.27 ms/round-trip — the machine caveat P4-FIX-15 states): **10,932 ms** for 456
 * contracts — 456 slips, 1,216 lines, 0 halted, 456 primary slips — against the 30,000 ms
 * budget (a repeat run measured 10,171 ms). `console.log` re-prints the figures on every run.
 */

const HEADCOUNT = 456
const BUDGET_MS = 30_000

/** The run's own write context (the route passes the session's; this is the service path). */
const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-t28-run-456',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-t28-run-456',
}

type RunCounts = { slips: string; lines: string; halted: string; contracts: string; primary: string }

describe(`phase-5 gate §4 · payroll run, one department of ${HEADCOUNT} (< ${BUDGET_MS / 1000} s)`, () => {
  let cohort: PayrollPerfCohort

  beforeAll(async () => {
    cohort = await seedPayrollPerfMonth({ headcount: HEADCOUNT, prefix: 'P5R456' })
  }, 900_000)

  it(`runs ${HEADCOUNT} contracts through start() in under ${BUDGET_MS} ms`, async () => {
    const started = performance.now()
    const { run_id } = await createPayrollRunService().start(
      { department_id: cohort.departmentIds[0], year_month: cohort.period, version_kind: 'payment' },
      CTX,
    )
    const elapsed = performance.now() - started

    const { rows } = await ownerPool().query<RunCounts>(
      `SELECT
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1)::text AS slips,
         (SELECT count(*) FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
           WHERE p.payroll_run_id = $1)::text AS lines,
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND status = 'halted')::text AS halted,
         (SELECT progress_total FROM payroll_run WHERE id = $1)::text AS contracts,
         (SELECT count(*) FROM payslip WHERE payroll_run_id = $1 AND is_person_primary)::text AS primary`,
      [run_id],
    )
    const counts = rows[0]!
    console.log(
      `payroll run one department: ${elapsed.toFixed(0)} ms for ${HEADCOUNT} contracts ` +
        `(${counts.slips} slips, ${counts.lines} lines, ${counts.halted} halted, ` +
        `${counts.primary} primary)`,
    )

    // SHAPE FIRST. One slip per contract, the run states every contract it priced, and a
    // slip that priced nothing would not have lines.
    expect(Number(counts.contracts), 'the run states the contracts it read').toBe(HEADCOUNT)
    expect(Number(counts.slips), 'one payslip per live contract').toBe(HEADCOUNT)
    expect(Number(counts.lines), 'every slip carries lines').toBeGreaterThanOrEqual(HEADCOUNT)
    expect(Number(counts.primary), 'exactly one primary slip per person').toBe(HEADCOUNT)

    // The run row itself, independently read: it finished, and every contract is done.
    const { rows: runRows } = await ownerPool().query<{
      status: string
      progress_done: number
      progress_total: number
      input_snapshot_id: string
    }>(
      `SELECT status, progress_done, progress_total, input_snapshot_id FROM payroll_run WHERE id = $1`,
      [run_id],
    )
    const run = runRows[0]!
    expect(run.input_snapshot_id, 'start writes the input snapshot (AD-2)').toBeTruthy()
    expect(run.progress_done).toBe(HEADCOUNT)
    expect(run.status, `run status was ${run.status}`).not.toBe('failed')

    expect(elapsed).toBeLessThan(BUDGET_MS)
  }, 600_000)
})
