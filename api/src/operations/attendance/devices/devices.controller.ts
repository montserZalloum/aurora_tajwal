import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common'
import {
  deviceHealthQuerySchema,
  listDevicesQuerySchema,
  triggerDevicePullSchema,
  type DeviceHealthQuery,
  type DeviceHealthResponse,
  type DeviceListResponse,
  type DevicePullRow,
  type ListDevicesQuery,
  type TriggerDevicePullInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createDeviceService } from '../index.js'
import { notFoundOn404 } from './devices-support.js'
import type { DeviceWriteContext } from './pull.js'

/**
 * `POST /api/devices/{id}/pull`, `GET /api/devices/health` and `GET /api/devices` (PD-216,
 * PD-320). The other seven `/devices*`/`/metrics/attendance` routes — including
 * `GET /devices/{id}`, which would SHADOW `health` — are P3-T31's (PD-216, PD-217); this
 * controller does not register any of them "while in the neighbourhood". `list` is
 * declared LAST, after `health`, so the shadowing hazard stays visible in one place.
 *
 * `pull` is T12's one by-id route and takes the P3-T29 tenancy probe
 * (`tenancy-probe.spec.ts`) — `device.legal_entity_id` is `NOT NULL DEFAULT
 * default_legal_entity_id()` (0304:33), so a foreign id is scoped out (PD-223). `health`
 * and `list` are scope-filtered, never by-id, and need no probe.
 *
 * `pull` and `health` answer Nest's own unadorned status for their verb — `201` for `pull`
 * (a `POST` with no `@HttpCode()`, and the row it writes is the response's own identity,
 * PD-219) and `200` for `health` and `list` — neither is a pinned decision (DECISIONS.md's
 * unnumbered row right after PD-225).
 *
 * A fresh `createDeviceService()` per handler, never resolved at construction —
 * `queues/queue.controller.ts`'s own reasoning: `createTestApp()` compiles the whole
 * `AppModule` once per HTTP spec file, and a factory resolved at construction time would
 * fail every spec in the repository the moment a sibling factory in this module still
 * throws.
 */
@Controller('devices')
export class DevicesController {
  @RequirePermission('attendance.device.manage')
  @Post(':id/pull')
  async pull(
    @Param('id') id: string,
    @Body(zodBody(triggerDevicePullSchema)) body: TriggerDevicePullInput,
    @Req() request: HttpRequest,
  ): Promise<DevicePullRow> {
    const scope = requestScope(request)
    const ctx: DeviceWriteContext = {
      actorId: scope.principal.userAccountId,
      actorRole: scope.principal.roles[0] ?? '',
      realm: scope.principal.realm,
      requestId: request.requestId,
      ip: request.ip,
      legalEntityId: scope.principal.legalEntityId,
    }
    return await notFoundOn404(() => createDeviceService().pull(id, body, ctx))
  }

  @RequirePermission('attendance.device_health.read')
  @Get('health')
  async health(
    @Query(zodBody(deviceHealthQuerySchema)) query: DeviceHealthQuery,
    @Req() request: HttpRequest,
  ): Promise<DeviceHealthResponse> {
    return await createDeviceService().health(requestScope(request), query)
  }

  /** `GET /devices` (PD-320) — the registry list. PD-316: the guard takes both codes —
   *  `attendance.device.manage` (A-15) OR `attendance.import.run` (T-5's device picker). */
  @RequirePermission('attendance.device.manage', 'attendance.import.run')
  @Get()
  async list(
    @Query(zodBody(listDevicesQuerySchema)) query: ListDevicesQuery,
    @Req() request: HttpRequest,
  ): Promise<DeviceListResponse> {
    return await createDeviceService().list(requestScope(request), query)
  }
}
