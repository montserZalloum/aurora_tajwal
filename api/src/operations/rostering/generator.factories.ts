import type { CycleService, ShiftTypeService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T04 owns this file: shift types, cycles, the generator and the `transition_day` kind. */

export function createShiftTypeService(): ShiftTypeService {
  return owedBy('ShiftTypeService', 'P2-T04')
}

export function createCycleService(): CycleService {
  return owedBy('CycleService', 'P2-T04')
}
