import type { DeviceService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T12b owns this file: device pulls and health. */

export function createDeviceService(): DeviceService {
  return owedBy('DeviceService', 'P3-T12b')
}
