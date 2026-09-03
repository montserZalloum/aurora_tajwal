import { Module } from '@nestjs/common'
import { ProjectionController } from './projection.controller.js'
import { TransitionDayController } from './transition-day.controller.js'

/**
 * P2-T09 — GET /required-hours · GET /roster-hours · GET /transition-days — READ ONLY (PRD-INV-2)
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [ProjectionController, TransitionDayController] })
export class RosteringProjectionModule {}
