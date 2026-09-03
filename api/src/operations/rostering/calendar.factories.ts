import type { HolidayService, SpecialPeriodService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T07 owns this file: holidays, per-client recognition and special-period windows. */

export function createHolidayService(): HolidayService {
  return owedBy('HolidayService', 'P2-T07')
}

export function createSpecialPeriodService(): SpecialPeriodService {
  return owedBy('SpecialPeriodService', 'P2-T07')
}
