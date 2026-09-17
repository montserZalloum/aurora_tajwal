import { Module } from '@nestjs/common'
import { PayrollOverrideController } from './payroll-override.controller.js'

/**
 * P5-T16 — the payroll override HTTP surface (`money/payroll`).
 *
 * WHICH PATHS ARE THE KERNEL'S AND WHICH ARE T16'S. The phase-0 `OverrideController`
 * (`kernel/audit/override.controller.ts`) answers the audit read at `GET /overrides/audit`
 * guarded by `audit.override.read`; it must not import money. T16 owns the base path
 * (spec §4, §2.18): `GET /overrides?subject=&status=` (PD-425's scoped line list),
 * `GET /overrides/preview?subject=&applied_value=`, `POST /overrides`,
 * `POST /overrides/{id}/approve`, `POST /overrides/{id}/apply`, `POST /overrides/{id}/void`.
 *
 * Factories it imports from `./index.js`: `createPayrollOverrideService`.
 */
@Module({ controllers: [PayrollOverrideController] })
export class PayrollOverrideModule {}
