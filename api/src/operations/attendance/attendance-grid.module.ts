import { Module } from '@nestjs/common'
import { ComparisonController } from './grid/comparison.controller.js'
import { GridController } from './grid/grid.controller.js'
import { ManualEntryController } from './grid/manual-entry.controller.js'
import { PasteController } from './grid/paste.controller.js'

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
@Module({ controllers: [GridController, ManualEntryController, PasteController, ComparisonController] })
export class AttendanceGridModule {}
