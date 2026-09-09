import { Module } from '@nestjs/common'
import { DevicesController } from './devices/devices.controller.js'
import { MetricsController } from './devices/metrics.controller.js'
import { TravelMatrixController } from './devices/travel-matrix.controller.js'

/**
 * P3-T12a — PUT /travel-matrix (PD-222/PD-223). P3-T12b — POST /devices/{id}/pull and
 * GET /devices/health (PD-216, PD-219, PD-222). P3-T32 added GET /devices (PD-320) to the
 * same `DevicesController` — T-5's device picker was found wired to it (PD-316). P3-T31
 * lands the rest: GET /travel-matrix on `TravelMatrixController` (PD-331), the four device
 * writes and GET/PUT /devices/alert-rules on `DevicesController` (PD-328…PD-330), and
 * GET /metrics/attendance on its own new `MetricsController` (PD-333) — every route PD-216
 * deferred is now registered except `GET /devices/{id}`, which would SHADOW `health` and is
 * never added.
 *
 * Each lane owns only this module's own `controllers` array and the files it imports.
 *
 * A controller that threw would turn a phase-3 404 into a 500; every controller here
 * registers only the routes its own gate specs assert against, so every other phase-3 path
 * this module could have shadowed still answers 404 in the real error envelope.
 */
@Module({ controllers: [TravelMatrixController, DevicesController, MetricsController] })
export class AttendanceDeviceModule {}
