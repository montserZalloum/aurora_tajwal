import type { GridService } from './index.js'
import { PgGridService } from './grid/grid.service.js'
import { createManualEntryService } from './grid/manual-entry.service.js'

/**
 * P3-T11a landed the grid read surface (`GET /attendance/grid`, `GET
 * /attendance/person-month`) on `PgGridService`; `mismatch`/`rosterVsActual` still throw
 * `owedBy(…, 'P3-T30')` (PD-214's deferral). P3-T11b composes the write surface here rather
 * than editing `grid/grid.service.ts` (left to T11a) — `PgGridService`'s three write methods
 * are never called; this factory's returned object always wins for those keys.
 */
export function createGridService(): GridService {
  const grid = new PgGridService()
  const writes = createManualEntryService()
  return {
    grid: (ctx, query) => grid.grid(ctx, query),
    personMonth: (ctx, query) => grid.personMonth(ctx, query),
    mismatch: (ctx, query) => grid.mismatch(ctx, query),
    rosterVsActual: (ctx, query) => grid.rosterVsActual(ctx, query),
    manualEntry: (input, ctx) => writes.manualEntry(input, ctx),
    adjust: (recordId, input, ctx) => writes.adjust(recordId, input, ctx),
    acceptOutOfRoster: (recordId, input, ctx) => writes.acceptOutOfRoster(recordId, input, ctx),
  }
}
