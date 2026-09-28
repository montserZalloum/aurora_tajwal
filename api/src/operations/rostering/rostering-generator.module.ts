import { Module } from '@nestjs/common'
import { CycleController } from './cycle.controller.js'
import { startCycleCoverageSweep } from './generator/cycle-cache-sweep.js'
import { PatternSliceController } from './pattern-slice.controller.js'
import { ShiftTypeController } from './shift-type.controller.js'

/**
 * P2-T04 — GET/POST/PUT /shift-types · POST /shift-types/{id}/retire · GET/POST/PUT /cycles · POST /cycles/{id}/generate · POST /patterns/{id}/slices
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [ShiftTypeController, CycleController, PatternSliceController] })
export class RosteringGeneratorModule {
  /** 0735: the cycle cache's boot + daily sweep, once per process. */
  constructor() {
    startCycleCoverageSweep()
  }
}
