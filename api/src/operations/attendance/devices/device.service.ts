import type {
  AttendanceMetricsQuery,
  AttendanceMetricsResponse,
  CreateDeviceInput,
  DeviceAlertRuleListResponse,
  DeviceHealthQuery,
  DeviceHealthResponse,
  DeviceListResponse,
  DevicePullRow,
  DeviceRow,
  ListDevicesQuery,
  PutAlertRulesInput,
  RetireDeviceInput,
  TriggerDevicePullInput,
  UpdateDeviceInput,
} from '@tajwal/contracts'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import type { WriteContext } from '../../../platform/db/repository.js'
import type { DeviceService } from '../index.js'
import { owedBy } from '../not-implemented.js'
import { health } from './health.js'
import { pull } from './pull.js'

/**
 * `POST /devices/{id}/pull` and `GET /devices/health` ONLY (PD-216). The other seven
 * interface methods stay `owedBy(…, 'P3-T31')`: no api spec exercises `list`, `create`,
 * `update`, `retire`, `alertRules`, `putAlertRules` or `metrics` (PD-216, PD-217), and
 * `attendance-device.module.ts` registers no controller for any of them.
 */
export class PgDeviceService implements DeviceService {
  async list(_ctx: ScopeContext, _query: ListDevicesQuery): Promise<DeviceListResponse> {
    return owedBy('DeviceService.list', 'P3-T31')
  }

  async create(_input: CreateDeviceInput, _ctx: WriteContext): Promise<DeviceRow> {
    return owedBy('DeviceService.create', 'P3-T31')
  }

  async update(_id: string, _input: UpdateDeviceInput, _ctx: WriteContext): Promise<DeviceRow> {
    return owedBy('DeviceService.update', 'P3-T31')
  }

  async retire(_id: string, _input: RetireDeviceInput, _ctx: WriteContext): Promise<DeviceRow> {
    return owedBy('DeviceService.retire', 'P3-T31')
  }

  async health(ctx: ScopeContext, query: DeviceHealthQuery): Promise<DeviceHealthResponse> {
    return health(ctx, query)
  }

  async pull(id: string, input: TriggerDevicePullInput, ctx: WriteContext): Promise<DevicePullRow> {
    return pull(id, input, ctx)
  }

  async alertRules(_ctx: ScopeContext): Promise<DeviceAlertRuleListResponse> {
    return owedBy('DeviceService.alertRules', 'P3-T31')
  }

  async putAlertRules(
    _input: PutAlertRulesInput,
    _ctx: WriteContext,
  ): Promise<DeviceAlertRuleListResponse> {
    return owedBy('DeviceService.putAlertRules', 'P3-T31')
  }

  async metrics(_ctx: ScopeContext, _query: AttendanceMetricsQuery): Promise<AttendanceMetricsResponse> {
    return owedBy('DeviceService.metrics', 'P3-T31')
  }
}
