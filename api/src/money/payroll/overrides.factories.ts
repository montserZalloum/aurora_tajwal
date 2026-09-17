import type { PayrollOverrideService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T16 owes this file — override → payroll write path (spec §2.18; third meeting §5.2,
 * BR-16; tasks.md T16).
 *
 * `is_override` may be set ONLY by the apply path (migration 0504's trigger, SQLSTATE
 * P5001); apply is blocked with 409 `PeriodClosed` after close. The phase-0
 * `OverrideController` (`kernel/audit/override.controller.ts`) keeps the KERNEL's own
 * `GET /overrides` read; T16's paths are the rest.
 *
 * Routes `PayrollOverrideModule` will register: `GET /overrides/preview?subject=&applied_value=`,
 * `POST /overrides`, `POST /overrides/{id}/approve`, `…/apply`, `…/void`.
 */

export function createPayrollOverrideService(): PayrollOverrideService {
  return owedBy('PayrollOverrideService', 'P5-T16')
}
