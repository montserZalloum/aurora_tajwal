import { Module } from '@nestjs/common'
import { ComparisonController } from './grid/comparison.controller.js'
import { GridController } from './grid/grid.controller.js'
import { ManualEntryController } from './grid/manual-entry.controller.js'
import { PasteController } from './grid/paste.controller.js'
import { drainAttendanceOutOfRoster } from './grid/out-of-roster-drain.js'
import { startRosterMismatchSweep } from './grid/roster-mismatch-trigger.js'
import { registerDayFactsPreviewer } from './facts/day-facts-preview.factories.js'
import { REFRESH_CONSUMERS, registerRefreshDrainHook } from '../rostering/index.js'

/**
 * P3-T11 — GET /attendance/grid · POST /attendance/manual · PUT /attendance/{id}
 * POST /attendance/paste · POST /attendance/paste/{diff_id}/apply · POST /attendance/suggest
 * POST /attendance/{id}/accept-out-of-roster · GET /attendance/person-month
 * GET /attendance/mismatch · GET /attendance/roster-vs-actual
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. The lane owns only this
 * module's own `controllers` array and the files it imports.
 *
 * P3-T11a landed `GridController` (the two GETs). P3-T11b adds `ManualEntryController`
 * (`POST /attendance/manual`, `PUT /attendance/{id}`,
 * `POST /attendance/{id}/accept-out-of-roster`). P3-T11c adds `PasteController`
 * (`POST /attendance/suggest`, `POST /attendance/paste`,
 * `POST /attendance/paste/{diff_id}/apply`). P3-T30 adds `ComparisonController`
 * (`GET /attendance/mismatch`, `GET /attendance/roster-vs-actual` — the two §2.17
 * comparison reads; PD-214's deferral closed).
 */
// ORDER MATTERS: GridController ends with PD-620's catch-all `GET /attendance/:id`, and
// Nest matches routes in registration order, so every controller with a literal
// single-segment `GET /attendance/<name>` (ComparisonController's `mismatch` and
// `roster-vs-actual`) must be registered before it — otherwise T-13 and T-14 read 404.
@Module({ controllers: [ComparisonController, ManualEntryController, PasteController, GridController] })
export class AttendanceGridModule {
  /**
   * P3-T24d, PD-335: `drainAttendanceOutOfRoster`'s only production caller is this
   * registration, made ONCE per process, at boot — never from a request. PD-150's
   * boundary stays exactly as drawn: nothing under `operations/rostering` imports
   * `operations/attendance`; this module already imports rostering's barrel (attendance →
   * rostering is the allowed direction) and hands ITS hook to rostering's own
   * `drainRefreshQueue`, which runs every registered hook on its own transaction after its
   * own work. The registry is a `Map` keyed by consumer name, so a second construction
   * (`createTestApp()` compiles `AppModule` once per spec file) replaces rather than
   * duplicates.
   */
  constructor() {
    registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, drainAttendanceOutOfRoster)
    // PD-546: the §2.13 detector's boot + hourly sweep over each entity's last finished month
    // (`roster-mismatch-trigger.ts`). Once per process; a no-op when auto-detect is disabled.
    startRosterMismatchSweep()
    // RE-008/PD-568/569 — the dry-run preview's third seam (`dayFactsPreviewRegistry`): the
    // kernel never imports `operations/attendance`, so this module registers the real
    // `DayFactsPreviewer` here, the same pattern `PayrollRunModule`/`ClassificationModule`
    // use for their own seams.
    registerDayFactsPreviewer()
  }
}
