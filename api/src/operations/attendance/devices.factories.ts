import type { DeviceService, TravelMatrixService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T12 owns this file: the device registry, pulls, health, metrics and the travel matrix. */

export function createDeviceService(): DeviceService {
  return owedBy('DeviceService', 'P3-T12')
}

export function createTravelMatrixService(): TravelMatrixService {
  return owedBy('TravelMatrixService', 'P3-T12')
}
