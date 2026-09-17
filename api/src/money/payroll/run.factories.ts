import type {
  PayrollComputeJobHandler,
  PayrollDiffService,
  PayrollInputSnapshotWriter,
  PayrollRunService,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T05 owes this file — run lifecycle: snapshots, pg-boss job, halts, re-entrancy, SSE,
 * versions (spec §1.1, §2.1; tasks.md T05).
 *
 * Routes this lane's module (`PayrollRunModule`) will register: `POST /payroll/runs`,
 * `GET /payroll/runs?period=&cycle=`, `GET /payroll/runs/{id}`,
 * `GET /payroll/runs/{id}/payslips?halted=`, `GET /payroll/runs/{a}/diff/{b}`,
 * `POST /payroll/runs/{id}/freeze`, `GET /payslips/{id}`, `GET /payslips/{id}/trace`,
 * `GET /persons/{id}/payslip?period=`.
 *
 * A failed run is never mutated: a re-run INSERTs a new `payroll_run` with
 * `resumed_from_run_id`, and the diff reason vocabulary is closed (`DIFF_REASONS`).
 */

/** pg-boss queue name for an asynchronous payroll run (spec §2.1). */
export const PAYROLL_RUN_QUEUE = 'payroll-run'

export function createPayrollRunService(): PayrollRunService {
  return owedBy('PayrollRunService', 'P5-T05')
}

export function createPayrollComputeJobHandler(): PayrollComputeJobHandler {
  return owedBy('PayrollComputeJobHandler', 'P5-T05')
}

export function createPayrollInputSnapshotWriter(): PayrollInputSnapshotWriter {
  return owedBy('PayrollInputSnapshotWriter', 'P5-T05')
}

export function createPayrollDiffService(): PayrollDiffService {
  return owedBy('PayrollDiffService', 'P5-T05')
}
