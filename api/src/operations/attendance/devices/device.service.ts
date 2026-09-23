import type {
  AttendanceMetricsQuery,
  AttendanceMetricsResponse,
  CreateDeviceInput,
  DeviceBadgeListResponse,
  DeviceAlertRuleListResponse,
  DeviceHealthQuery,
  DeviceHealthResponse,
  DeviceListResponse,
  DevicePullRow,
  DeviceRow,
  ListDeviceBadgesQuery,
  ListDevicesQuery,
  PutAlertRulesInput,
  RetireDeviceInput,
  TriggerDevicePullInput,
  UpdateDeviceInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { DeviceService } from '../index.js'
import { listAlertRules, putAlertRules } from './alert-rules.js'
import { badges } from './badges.js'
import { health } from './health.js'
import { list } from './list.js'
import { metrics } from './metrics.js'
import { pull } from './pull.js'
import { createDevice, retireDevice, updateDevice } from './registry.js'

/**
 * `POST /devices/{id}/pull`, `GET /devices/health`, `GET /devices` (PD-320), `POST /devices`,
 * `PUT /devices/{id}`, `POST /devices/{id}/retire`, `GET`/`PUT /devices/alert-rules` and
 * `GET /metrics/attendance` (P3-T31, PD-328…PD-333) — every `DeviceService` method now has a
 * real body, each in its own file: `registry.ts` (the three writes), `alert-rules.ts`,
 * `metrics.ts`.
 */
export class PgDeviceService implements DeviceService {
  async list(ctx: ScopeContext, query: ListDevicesQuery): Promise<DeviceListResponse> {
    return list(ctx, query)
  }

  async badges(ctx: ScopeContext, query: ListDeviceBadgesQuery): Promise<DeviceBadgeListResponse> {
    return badges(ctx, query)
  }

  async create(input: CreateDeviceInput, ctx: WriteContext): Promise<DeviceRow> {
    return createDevice(input, ctx)
  }

  async update(id: string, input: UpdateDeviceInput, ctx: WriteContext): Promise<DeviceRow> {
    return updateDevice(id, input, ctx)
  }

  async retire(id: string, input: RetireDeviceInput, ctx: WriteContext): Promise<DeviceRow> {
    return retireDevice(id, input, ctx)
  }

  async health(ctx: ScopeContext, query: DeviceHealthQuery): Promise<DeviceHealthResponse> {
    return health(ctx, query)
  }

  async pull(id: string, input: TriggerDevicePullInput, ctx: WriteContext): Promise<DevicePullRow> {
    return pull(id, input, ctx)
  }

  async alertRules(ctx: ScopeContext): Promise<DeviceAlertRuleListResponse> {
    return listAlertRules(ctx)
  }

  async putAlertRules(input: PutAlertRulesInput, ctx: WriteContext): Promise<DeviceAlertRuleListResponse> {
    return putAlertRules(input, ctx)
  }

  async metrics(ctx: ScopeContext, query: AttendanceMetricsQuery): Promise<AttendanceMetricsResponse> {
    return metrics(ctx, query)
  }
}
