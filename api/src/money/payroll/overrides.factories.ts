import type { PayrollOverrideService } from './index.js'
import { createPayrollOverrideService as createService } from './overrides/service.js'

/**
 * P5-T16 — the override → payroll write path (spec §2.18; third meeting §5.2, BR-16).
 *
 * `is_override` may be set ONLY by the apply path (migration 0504's trigger, SQLSTATE
 * P5001); apply is blocked with 409 `PeriodClosed` after close (and by the frozen-run rail
 * 0514's P5004). The phase-0 `OverrideController` keeps the KERNEL's own audit read at
 * `GET /overrides/audit`; this service owns the payroll reads and writes.
 *
 * Routes `PayrollOverrideModule` registers: `GET /overrides?subject=&status=` (PD-425),
 * `GET /overrides/preview?subject=&applied_value=`, `POST /overrides`,
 * `POST /overrides/{id}/approve`, `…/apply`, `…/void`.
 */
export function createPayrollOverrideService(): PayrollOverrideService {
  return createService()
}
