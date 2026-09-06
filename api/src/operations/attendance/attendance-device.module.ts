import { Module } from '@nestjs/common'
import { TravelMatrixController } from './devices/travel-matrix.controller.js'

/**
 * P3-T12a — PUT /travel-matrix (PD-222/PD-223). GET /devices · POST /devices ·
 * PUT /devices/{id} · GET /devices/health · POST /devices/{id}/pull ·
 * GET/PUT /devices/alert-rules are P3-T12b's, registered here when that lane lands;
 * GET /travel-matrix and GET /metrics/attendance are P3-T31's (PD-216/PD-217).
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. Each lane owns only this
 * module's own `controllers` array and the files it imports — this lane adds
 * `TravelMatrixController` only, never `DevicesController` (P3-T12b's).
 *
 * An empty module registers NO controller and therefore no route, so every phase-3 path
 * still answers 404 in the real error envelope — which is the correct red for the fifty-one
 * spec files that assert against HTTP, and the property that made registering these six
 * modules safe before any lane landed. A controller that threw would turn each of those
 * 404s into a 500.
 */
@Module({ controllers: [TravelMatrixController] })
export class AttendanceDeviceModule {}
