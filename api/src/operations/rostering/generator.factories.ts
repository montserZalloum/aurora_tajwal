import type { CycleService, ShiftTypeService } from './index.js'
import { PgCycleService } from './cycle.service.js'
import { PgShiftTypeService } from './shift-type.service.js'

/** P2-T04 owns this file: shift types, cycles, the generator and the `transition_day` kind. */

export function createShiftTypeService(): ShiftTypeService {
  return new PgShiftTypeService()
}

export function createCycleService(): CycleService {
  return new PgCycleService()
}
