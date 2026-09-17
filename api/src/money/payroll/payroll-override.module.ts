import { Module } from '@nestjs/common'

/**
 * P5-T16 — the payroll override HTTP surface (`money/payroll`).
 *
 * WHICH PATHS ARE THE KERNEL'S AND WHICH ARE T16'S. The phase-0
 * `OverrideController` (`kernel/audit/override.controller.ts`) keeps `GET /overrides` —
 * the audit read guarded by `audit.override.read`. T16 owns the PAYROLL write path
 * (spec §4, §2.18): `GET /overrides/preview?subject=&applied_value=`, `POST /overrides`,
 * `POST /overrides/{id}/approve`, `POST /overrides/{id}/apply`, `POST /overrides/{id}/void`.
 * The two do not overlap: the kernel reads the override entity, T16 writes the payslip
 * through it.
 *
 * Factories it imports from `./index.js`: `createPayrollOverrideService`.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollOverrideModule {}
