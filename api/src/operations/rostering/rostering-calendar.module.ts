import { Module } from '@nestjs/common'
import { HolidayCalendarController, HolidayController } from './holiday.controller.js'
import { SpecialPeriodController } from './special-period.controller.js'

/**
 * P2-T07 — GET/POST /holiday-calendars · GET/POST/PUT /holidays · PUT /holidays/{id}/recognition · POST /holidays/{id}/archive · GET/POST/PUT /special-periods
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [HolidayCalendarController, HolidayController, SpecialPeriodController] })
export class RosteringCalendarModule {}
