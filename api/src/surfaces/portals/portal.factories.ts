import type { ClientPortalService, EmployeePortalService } from './index.js'
import { createPgClientPortalService } from './client-portal.service.js'
import { createPgEmployeePortalService } from './employee-portal.service.js'

/**
 * P6-T10 — the portal API (client sheets, employee `me/*`), the audited-read
 * write and the hard `client_id`/`person_id = me` scope predicate (`tasks.md`
 * wave 2, spec §2.10). Landed — both factories return the real services.
 */
export function createClientPortalService(): ClientPortalService {
  return createPgClientPortalService()
}

export function createEmployeePortalService(): EmployeePortalService {
  return createPgEmployeePortalService()
}
