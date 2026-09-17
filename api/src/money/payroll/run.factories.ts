import type {
  PayrollComputeJobHandler,
  PayrollDiffService,
  PayrollInputSnapshotWriter,
  PayrollRunService,
} from './index.js'
import { createPayrollDiffService as createDiff } from './run/diff.js'
import { createPayrollComputeJobHandler as createJobHandler } from './run/job.js'
import { createPayrollRunService as createRunService } from './run/service.js'
import { createPayrollInputSnapshotWriter as createSnapshotWriter } from './run/snapshot.js'

/**
 * P5-T05 — the run lifecycle's four factories (spec §1.1, §2.1, §2.17; tasks.md T05).
 *
 * Routes `PayrollRunModule` registers: `POST /payroll/runs`,
 * `GET /payroll/runs?period=&cycle=`, `GET /payroll/runs/{id}`,
 * `GET /payroll/runs/{id}/payslips?halted=`, `GET /payroll/runs/{a}/diff/{b}`,
 * `POST /payroll/runs/{id}/freeze`, `GET /payslips/{id}`, `GET /payslips/{id}/trace`,
 * `GET /persons/{id}/payslip?period=`.
 *
 * A failed run is never mutated: a re-run INSERTs a new `payroll_run` with
 * `resumed_from_run_id`, and the diff reason vocabulary is closed (`DIFF_REASONS`).
 */

export function createPayrollRunService(): PayrollRunService {
  return createRunService()
}

export function createPayrollComputeJobHandler(): PayrollComputeJobHandler {
  return createJobHandler()
}

export function createPayrollInputSnapshotWriter(): PayrollInputSnapshotWriter {
  return createSnapshotWriter() as PayrollInputSnapshotWriter
}

export function createPayrollDiffService(): PayrollDiffService {
  return createDiff()
}

// The queue name and the worker registration live with the job handler; re-exported here
// so a caller of the barrel reaches them in the same statement as the factory.
export { PAYROLL_RUN_QUEUE, registerPayrollRunJob } from './run/job.js'
