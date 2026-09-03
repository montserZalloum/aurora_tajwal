import { PgHolidayService } from './holiday.service.js'
import type { HolidayService, SpecialPeriodService } from './index.js'
import { PgSpecialPeriodService } from './special-period.service.js'

/** P2-T07 owns this file: holidays, per-client recognition and special-period windows. */

export function createHolidayService(): HolidayService {
  return new PgHolidayService()
}

export function createSpecialPeriodService(): SpecialPeriodService {
  return new PgSpecialPeriodService()
}
