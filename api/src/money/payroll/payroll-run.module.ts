import { Module } from '@nestjs/common'
import { registerPayrollDryRunEvaluator, registerPayrollPreviewer } from './pay-model.factories.js'
import { PayrollRunController } from './payroll-run.controller.js'
import { registerPayrollQueueRechecks } from './queue-rechecks/index.js'

/**
 * P5-T05 — the payroll run HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `POST /payroll/runs`,
 * `GET /payroll/runs?period=&cycle=`, `GET /payroll/runs/{id}`,
 * `GET /payroll/runs/{id}/payslips?halted=`, `GET /payroll/runs/{a}/diff/{b}`,
 * `POST /payroll/runs/{id}/freeze`, `GET /payslips/{id}`, `GET /payslips/{id}/trace`,
 * `GET /persons/{id}/payslip?period=`.
 *
 * Factories it imports from `./index.js`: `createPayrollRunService`,
 * `createPayrollComputeJobHandler`, `createPayrollInputSnapshotWriter`,
 * `createPayrollDiffService`, `PAYROLL_RUN_QUEUE`.
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason every
 * phase-3/4 lane module is (`ORCHESTRATION.md` §2.3): `app.module.ts` is the one file
 * every lane would otherwise edit. The lane owns only this module's own `controllers`
 * array and the files it imports.
 *
 * PD-362 — AT BOOT, ONCE PER PROCESS, this module registers the payroll dry-run evaluator
 * on the kernel's seam. The kernel declares `dryRunEvaluatorRegistry` and never imports
 * money; the money module registers its evaluator here (the P4-FIX-12b pattern). The registry
 * is keyed by consumer name, so the second `AppModule` construction `createTestApp()`
 * performs per spec file REPLACES this registration rather than stacking a duplicate.
 *
 * RE-008 (PD-568) — the SAME boot call also registers this module's `PayrollPreviewer`
 * on `payrollPreviewRegistry`, the kernel's second money seam: the real dry run now
 * prices every kind through the actual payroll evaluator, never a cohort stand-in.
 */
@Module({ controllers: [PayrollRunController] })
export class PayrollRunModule {
  constructor() {
    registerPayrollDryRunEvaluator()
    registerPayrollPreviewer()
    registerPayrollQueueRechecks()
  }
}
