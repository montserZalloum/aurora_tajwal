import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common'
import {
  createDeviceSchema,
  deviceHealthQuerySchema,
  listDeviceBadgesQuerySchema,
  listDevicesQuerySchema,
  putAlertRulesSchema,
  retireDeviceSchema,
  triggerDevicePullSchema,
  updateDeviceSchema,
  type CreateDeviceInput,
  type DeviceAlertRuleListResponse,
  type DeviceBadgeListResponse,
  type DeviceHealthQuery,
  type DeviceHealthResponse,
  type DeviceListResponse,
  type DevicePullRow,
  type DeviceRow,
  type ListDeviceBadgesQuery,
  type ListDevicesQuery,
  type PutAlertRulesInput,
  type RetireDeviceInput,
  type TriggerDevicePullInput,
  type UpdateDeviceInput,
} from '@tajwal/contracts'
import type { HttpRequest } from '../../../platform/http/http-request.js'
import { RequirePermission } from '../../../platform/http/permission.guard.js'
import { requestScope } from '../../../platform/http/session.guard.js'
import { zodBody } from '../../../platform/http/validation.pipe.js'
import { createDeviceService } from '../index.js'
import { notFoundOn404 } from './devices-support.js'
import type { DeviceWriteContext } from './pull.js'

/**
 * `POST /api/devices/{id}/pull`, `GET /api/devices/health`, `GET /api/devices` (PD-216,
 * PD-320), and P3-T31's five: `GET`/`PUT /api/devices/alert-rules`, `POST /api/devices`,
 * `PUT /api/devices/{id}`, `POST /api/devices/{id}/retire` (PD-328…PD-330).
 * `GET /api/devices/{id}` — which would SHADOW `health` — is still never registered.
 *
 * DECLARATION ORDER (PD-328): the two `alert-rules` routes are literal segments under the
 * same `:id`-shaped territory `PUT :id` also claims, and Nest matches in declaration order —
 * a `:id` route declared first would swallow `alert-rules` as if it were a device id and
 * answer "device alert-rules does not exist". So `alert-rules` is declared BEFORE `PUT :id`,
 * and `list` stays declared LAST, after `health`, so the whole shadowing hazard stays visible
 * in one place.
 *
 * `pull`, `PUT :id` and `POST :id/retire` are by-id routes and take the P3-T29 tenancy probe
 * (`tenancy-probe.spec.ts`) — `device.legal_entity_id` is `NOT NULL DEFAULT
 * default_legal_entity_id()` (0304:33), so a foreign id is scoped out (PD-223). `health`,
 * `list` and `alert-rules` are scope-filtered, never by-id, and need no probe.
 *
 * Statuses: `pull` and `POST /` (create) answer `201` — Nest's own default for a `POST` with
 * no `@HttpCode()`, and the row each writes is the response's own identity (PD-219, PD-328).
 * `health`, `list`, `alert-rules` (both verbs) and `PUT :id` answer `200`, Nest's default for
 * their verbs. `POST :id/retire` is a mutation of an EXISTING row, so it takes an explicit
 * `@HttpCode(200)` (`pair`/`rerun`/`sign`'s own precedent).
 *
 * A fresh `createDeviceService()` per handler, never resolved at construction —
 * `queues/queue.controller.ts`'s own reasoning: `createTestApp()` compiles the whole
 * `AppModule` once per HTTP spec file, and a factory resolved at construction time would
 * fail every spec in the repository the moment a sibling factory in this module still
 * throws.
 */
/** The one `DeviceWriteContext` builder every by-id write below shares — `pull`'s own,
 *  originally inline, now the one place all five construct it. */
function writeContextFrom(request: HttpRequest): DeviceWriteContext {
  const scope = requestScope(request)
  return {
    actorId: scope.principal.userAccountId,
    actorRole: scope.principal.roles[0] ?? '',
    realm: scope.principal.realm,
    requestId: request.requestId,
    ip: request.ip,
    legalEntityId: scope.principal.legalEntityId,
  }
}

@Controller('devices')
export class DevicesController {
  @RequirePermission('attendance.device.manage')
  @Post(':id/pull')
  async pull(
    @Param('id') id: string,
    @Body(zodBody(triggerDevicePullSchema)) body: TriggerDevicePullInput,
    @Req() request: HttpRequest,
  ): Promise<DevicePullRow> {
    return await notFoundOn404(() => createDeviceService().pull(id, body, writeContextFrom(request)))
  }

  @RequirePermission('attendance.device_health.read')
  @Get('health')
  async health(
    @Query(zodBody(deviceHealthQuerySchema)) query: DeviceHealthQuery,
    @Req() request: HttpRequest,
  ): Promise<DeviceHealthResponse> {
    return await createDeviceService().health(requestScope(request), query)
  }

  /**
   * `GET /devices/badges?device=&site=` (A-15's «البطاقات المسجّلة» panel). A LITERAL
   * segment, so it is declared here with `health` and `alert-rules` and before any
   * `:id`-shaped route, for the reason the header states (PD-328).
   *
   * The guard is A-15's own code alone. The answer carries person names, and every role
   * that holds `attendance.device.manage` holds `identity.person.read` too — but the two
   * codes cannot be required TOGETHER here: `@RequirePermission(a, b)` is an OR
   * (`permission.guard.ts:49-56`), and writing both would WIDEN the door rather than
   * narrow it, which is the opposite of what a reader of this line would assume.
   *
   * PD-527 adds `identity.identifier.create` — E-4's pre-import mapping asks «who already
   * holds this value on this serial» before it writes one. Every role holding that code
   * (`hr`, `data_entry`) holds `identity.person.read` too, so the names stay behind a
   * person-read holder; T-12's and T-5's codes still open nothing here.
   */
  @RequirePermission('attendance.device.manage', 'identity.identifier.create')
  @Get('badges')
  async badges(
    @Query(zodBody(listDeviceBadgesQuerySchema)) query: ListDeviceBadgesQuery,
    @Req() request: HttpRequest,
  ): Promise<DeviceBadgeListResponse> {
    return await createDeviceService().badges(requestScope(request), query)
  }

  /** `GET /devices/alert-rules` (PD-330) — T-12 reads the applied rule beside A-15 editing
   *  it, so the guard takes either code. Declared BEFORE `PUT :id` (PD-328). */
  @RequirePermission('attendance.device.manage', 'attendance.device_health.read')
  @Get('alert-rules')
  async getAlertRules(@Req() request: HttpRequest): Promise<DeviceAlertRuleListResponse> {
    return await createDeviceService().alertRules(requestScope(request))
  }

  /** `PUT /devices/alert-rules` (PD-330) — the whole rule set in one call. Declared BEFORE
   *  `PUT :id` (PD-328): a `:id` route declared first would swallow this literal segment. */
  @RequirePermission('attendance.device.manage')
  @Put('alert-rules')
  async putAlertRules(
    @Body(zodBody(putAlertRulesSchema)) body: PutAlertRulesInput,
    @Req() request: HttpRequest,
  ): Promise<DeviceAlertRuleListResponse> {
    return await notFoundOn404(() => createDeviceService().putAlertRules(body, writeContextFrom(request)))
  }

  /** `POST /devices` (A-15, PD-329) — the row it answers with is the row it just created. */
  @RequirePermission('attendance.device.manage')
  @Post()
  async create(
    @Body(zodBody(createDeviceSchema)) body: CreateDeviceInput,
    @Req() request: HttpRequest,
  ): Promise<DeviceRow> {
    return await notFoundOn404(() => createDeviceService().create(body, writeContextFrom(request)))
  }

  /** `PUT /devices/{id}` (A-15, PD-329) — a full replacement minus the serial. */
  @RequirePermission('attendance.device.manage')
  @Put(':id')
  async update(
    @Param('id') id: string,
    @Body(zodBody(updateDeviceSchema)) body: UpdateDeviceInput,
    @Req() request: HttpRequest,
  ): Promise<DeviceRow> {
    return await notFoundOn404(() => createDeviceService().update(id, body, writeContextFrom(request)))
  }

  /** `POST /devices/{id}/retire` (A-15, PD-329) — a mutation of an existing row, so `200`
   *  rather than a `POST`'s default `201` (`pair`/`rerun`/`sign`'s own precedent). */
  @RequirePermission('attendance.device.manage')
  @Post(':id/retire')
  @HttpCode(200)
  async retire(
    @Param('id') id: string,
    @Body(zodBody(retireDeviceSchema)) body: RetireDeviceInput,
    @Req() request: HttpRequest,
  ): Promise<DeviceRow> {
    return await notFoundOn404(() => createDeviceService().retire(id, body, writeContextFrom(request)))
  }

  /** `GET /devices` (PD-320) — the registry list. PD-316: the guard takes
   *  `attendance.device.manage` (A-15) OR `attendance.import.run` (T-5's device picker);
   *  PD-527 adds `identity.identifier.create` (E-4's device picker — the people who map a
   *  badge to a serial must be able to see which serials exist). Declared LAST, after every other route this controller owns, so the shadowing hazard
   *  PD-216/PD-328 name stays visible in one place. */
  @RequirePermission('attendance.device.manage', 'attendance.import.run', 'identity.identifier.create')
  @Get()
  async list(
    @Query(zodBody(listDevicesQuerySchema)) query: ListDevicesQuery,
    @Req() request: HttpRequest,
  ): Promise<DeviceListResponse> {
    return await createDeviceService().list(requestScope(request), query)
  }
}
