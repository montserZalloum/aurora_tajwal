import type { DeviceService } from './index.js'
import { PgDeviceService } from './devices/device.service.js'

/** P3-T12b owns this file: device pulls and health. */

export function createDeviceService(): DeviceService {
  return new PgDeviceService()
}
