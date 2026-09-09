import type { DailySheetService, SyncService } from './index.js'
import { PgDailySheetService } from './daily-sheet.service.js'
import { PgSyncService } from './sync.service.js'

/**
 * P3-T13's own factory seam (CONVENTIONS's `unresolved-badge.controller.ts` precedent:
 * `createXService()` resolved fresh inside every handler, never at construction time —
 * `createTestApp()` compiles the whole `AppModule` for every HTTP spec in the repository, so
 * a factory that threw at module-load time would fail every one of them, not only this
 * lane's three).
 *
 * `createDailySheetService()` LANDED under P3-T27 (9 Sep 2026): `GET /api/daily-sheets`,
 * `/{id}/print` and `POST /{id}/sign` are registered on `DailySheetsController`
 * (PD-322…PD-326).
 */

export function createSyncService(): SyncService {
  return new PgSyncService()
}

export function createDailySheetService(): DailySheetService {
  return new PgDailySheetService()
}
