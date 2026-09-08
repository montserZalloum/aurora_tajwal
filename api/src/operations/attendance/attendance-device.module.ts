import { Module } from '@nestjs/common'
import { DevicesController } from './devices/devices.controller.js'
import { TravelMatrixController } from './devices/travel-matrix.controller.js'

/**
 * P3-T12a — PUT /travel-matrix (PD-222/PD-223). P3-T12b — POST /devices/{id}/pull and
 * GET /devices/health (PD-216, PD-219, PD-222). P3-T32 adds GET /devices (PD-320) to the
 * same `DevicesController` — T-5's device picker was found wired to it (PD-316). The
 * remaining six `/devices*` routes and `GET /travel-matrix`/`GET /metrics/attendance` are
 * P3-T31's (PD-216/PD-217) and stay unregistered — in particular `GET /devices/{id}`, which
 * would SHADOW `health`.
 *
 * Each lane owns only this module's own `controllers` array and the files it imports —
 * T12a's `TravelMatrixController` and T12b's `DevicesController`, nothing else.
 *
 * A controller that threw would turn a phase-3 404 into a 500; both controllers here
 * register only the routes their own gate specs assert against, so every other
 * phase-3 path this module could have shadowed still answers 404 in the real error
 * envelope.
 */
@Module({ controllers: [TravelMatrixController, DevicesController] })
export class AttendanceDeviceModule {}
