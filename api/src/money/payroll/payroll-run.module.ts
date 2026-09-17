import { Module } from '@nestjs/common'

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
 */
@Module({})
export class PayrollRunModule {}
