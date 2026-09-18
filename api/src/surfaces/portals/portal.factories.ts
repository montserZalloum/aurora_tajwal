import type { ClientPortalService, EmployeePortalService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T10 — the portal API (client sheets, employee `me/*`), the audited-read
 * write and the hard `client_id`/`person_id = me` scope predicate (`tasks.md`
 * wave 2, spec §2.10). Both services throw until that lane lands.
 */
export function createClientPortalService(): ClientPortalService {
  return {
    dailySheet: () => owedBy('ClientPortalService.dailySheet', 'P6-T10'),
    monthlySheet: () => owedBy('ClientPortalService.monthlySheet', 'P6-T10'),
  }
}

export function createEmployeePortalService(): EmployeePortalService {
  return {
    me: () => owedBy('EmployeePortalService.me', 'P6-T10'),
    attendance: () => owedBy('EmployeePortalService.attendance', 'P6-T10'),
    payslip: () => owedBy('EmployeePortalService.payslip', 'P6-T10'),
    advances: () => owedBy('EmployeePortalService.advances', 'P6-T10'),
    leaveBalances: () => owedBy('EmployeePortalService.leaveBalances', 'P6-T10'),
    submitLeaveRequest: () => owedBy('EmployeePortalService.submitLeaveRequest', 'P6-T10'),
    submitAdvanceRequest: () => owedBy('EmployeePortalService.submitAdvanceRequest', 'P6-T10'),
  }
}
