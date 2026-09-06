import type { DailySheetService, SyncService } from './index.js'
import { PgSyncService } from './sync.service.js'

/**
 * P3-T13's own factory seam (CONVENTIONS's `unresolved-badge.controller.ts` precedent:
 * `createXService()` resolved fresh inside every handler, never at construction time —
 * `createTestApp()` compiles the whole `AppModule` for every HTTP spec in the repository, so
 * a factory that threw at module-load time would fail every one of them, not only this
 * lane's three).
 *
 * `createDailySheetService()` STILL THROWS (PD-179). `GET /api/daily-sheets`,
 * `/{id}/print` and `POST /{id}/sign` are P3-T26/T27's routes; no spec in the repository
 * asserts any of them, `SyncModule` registers no controller for them, and this lane's own
 * brief says so by name: leave it throwing rather than returning a plausible empty object,
 * which is how a control ends up present, green and dead.
 */

export function createSyncService(): SyncService {
  return new PgSyncService()
}

export function createDailySheetService(): DailySheetService {
  return owedBy('DailySheetService', 'P3-T26/T27')
}

/**
 * The one place a phase-3 factory in this module with no implementation yet says so. It
 * THROWS and names the task that owes the implementation rather than returning a plausible
 * empty object, which is how a control comes to be present, green and dead.
 */
function owedBy(service: string, task: string): never {
  throw new Error(`${service} is not implemented yet — ${task} owes it`)
}
