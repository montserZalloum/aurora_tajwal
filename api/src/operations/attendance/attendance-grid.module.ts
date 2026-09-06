import { Module } from '@nestjs/common'
import { GridController } from './grid/grid.controller.js'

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
 * P3-T11a is the first of three grid lanes to land here and registers only
 * `GridController` (the two GETs). `GET /attendance/mismatch` and
 * `GET /attendance/roster-vs-actual` are deferred to P3-T30 (PD-214) and register no
 * controller of their own yet; T11b's `manual-entry.controller.ts` and T11c's
 * `paste.controller.ts` still answer 404 until each lane lands, which is the correct red
 * for the spec files still pinned to them — a controller that threw would turn each of
 * those 404s into a 500.
 */
@Module({ controllers: [GridController] })
export class AttendanceGridModule {}
