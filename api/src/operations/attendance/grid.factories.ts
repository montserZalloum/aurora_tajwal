import type { GridService } from './index.js'
import { PgGridService } from './grid/grid.service.js'

/**
 * P3-T11a owns this file: the grid read surface (`GET /attendance/grid`, `GET
 * /attendance/person-month`). `PgGridService` returns a REAL service now — `grid()` and
 * `personMonth()` are implemented; `mismatch`/`rosterVsActual` throw `owedBy(…, 'P3-T30')`
 * (PD-214's deferral) and `manualEntry`/`adjust`/`acceptOutOfRoster` throw
 * `owedBy(…, 'P3-T11b')`, each individually, only when called.
 */
export function createGridService(): GridService {
  return new PgGridService()
}
