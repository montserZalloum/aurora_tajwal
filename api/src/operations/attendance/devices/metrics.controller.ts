import { Controller, Get, Query, Req } from '@nestjs/common'
import {
  attendanceMetricsQuerySchema,
  type AttendanceMetricsQuery,
  type AttendanceMetricsResponse,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createDeviceService } from '../index.js'

/**
 * `GET /api/metrics/attendance` (§7.7, P3-T31, PD-217/PD-333). Its own controller —
 * `metrics.controller.ts` — because it answers `/api/metrics/*`, a different resource root
 * from `/api/devices/*`, though it shares `DeviceService` (`device.service.ts`'s own
 * `metrics()`) with the rest of this module.
 *
 * A fresh `createDeviceService()` per handler, never resolved at construction —
 * `queues/queue.controller.ts`'s own reasoning: `createTestApp()` compiles the whole
 * `AppModule` once per HTTP spec file, and a factory resolved at construction time would
 * fail every spec in the repository the moment a sibling factory in this module still
 * throws.
 */
@Controller('metrics')
export class MetricsController {
  @RequirePermission('attendance.metrics.read')
  @Get('attendance')
  async attendance(
    @Query(zodBody(attendanceMetricsQuerySchema)) query: AttendanceMetricsQuery,
    @Req() request: HttpRequest,
  ): Promise<AttendanceMetricsResponse> {
    return await createDeviceService().metrics(requestScope(request), query)
  }
}
