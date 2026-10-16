import { Module } from '@nestjs/common'
import { badgeMappedHooks, deviceWorkCodeCorrectionHooks } from '../../kernel/identity/index.js'
import { reprocessBadge } from './ingestion/import.service.js'
import { reprocessDeviceWorkCodeCorrection } from './ingestion/device-work-code-correction.js'
import { ImportsController } from './ingestion/imports.controller.js'
import { ImportPreviewsController } from './ingestion/import-previews.controller.js'
import { ImportTemplatesController } from './ingestion/import-templates.controller.js'
import { PunchesController } from './ingestion/punches.controller.js'
import { TimesheetImportsController } from './timesheet/timesheet-import.controller.js'

/**
 * P3-T05 — POST /imports · GET /imports · GET /imports/{id} · GET /imports/{id}/cleaning-report
 * POST /imports/{id}/rerun · GET /punches · GET /punches/unresolved · POST /punches/pair
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. The lane owns only this
 * module's own `controllers` array and the files it imports.
 *
 * An empty module registers NO controller and therefore no route, so every phase-3 path
 * still answers 404 in the real error envelope — which is the correct red for the fifty-one
 * spec files that assert against HTTP, and the property that makes registering these six
 * modules now safe. A controller that threw would turn each of those 404s into a 500.
 */
/**
 * P3-T05 registered `ImportsController` (`POST /imports`, `GET /imports/{id}/cleaning-report`)
 * and `PunchesController` (`GET /punches/unresolved`, `POST /punches/pair`) — the four
 * routes wave 1A's spec files asserted against (R-I(b)/(d), PD-172). P3-T32 (PD-179,
 * PD-316…PD-318) fills the rest of both controllers in the same array: `GET /imports`,
 * `GET /imports/{id}`, `POST /imports/{id}/rerun` and `GET /punches` — all six routes this
 * lane's two controllers were always meant to carry now register together.
 */
/**
 * The one consumer of `kernel/identity`'s `badgeMappedHooks`: a new badge identifier
 * re-resolves the quarantined punches it covers (`reprocessBadge`). Registered here because
 * the arrow is operations → kernel (CONVENTIONS §1), keyed by consumer name so the second
 * `AppModule` construction a spec file performs replaces it rather than doubling it.
 */
@Module({ controllers: [ImportsController, ImportTemplatesController, ImportPreviewsController, PunchesController, TimesheetImportsController] })
export class AttendanceImportModule {
  constructor() {
    badgeMappedHooks.register('attendance_badge_reprocess', (event) => reprocessBadge(event.identifier, event.actor))
    deviceWorkCodeCorrectionHooks.register(
      'attendance_device_work_code_reprocess',
      reprocessDeviceWorkCodeCorrection,
    )
  }
}
