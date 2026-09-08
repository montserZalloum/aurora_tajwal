import type { GridService } from './index.js'
import { createComparisonService } from './grid/comparison.service.js'
import { PgGridService } from './grid/grid.service.js'
import { createManualEntryService } from './grid/manual-entry.service.js'

/**
 * P3-T11a landed the grid read surface (`GET /attendance/grid`, `GET
 * /attendance/person-month`) on `PgGridService`. P3-T11b composes the write surface here
 * rather than editing `grid/grid.service.ts` (left to T11a) — `PgGridService`'s three
 * write methods are never called; this factory's returned object always wins for those
 * keys. P3-T30 does the same for the two comparison reads (`mismatch`/`rosterVsActual`,
 * spec §2.17): `grid/comparison.service.ts` owns them, and `PgGridService` no longer
 * carries the `owedBy(…, 'P3-T30')` throws this object used to fall through to.
 */
export function createGridService(): GridService {
  const grid = new PgGridService()
  const comparison = createComparisonService()
  const writes = createManualEntryService()
  return {
    grid: (ctx, query) => grid.grid(ctx, query),
    personMonth: (ctx, query) => grid.personMonth(ctx, query),
    mismatch: (ctx, query) => comparison.mismatch(ctx, query),
    rosterVsActual: (ctx, query) => comparison.rosterVsActual(ctx, query),
    manualEntry: (input, ctx) => writes.manualEntry(input, ctx),
    adjust: (recordId, input, ctx) => writes.adjust(recordId, input, ctx),
    acceptOutOfRoster: (recordId, input, ctx) => writes.acceptOutOfRoster(recordId, input, ctx),
  }
}
