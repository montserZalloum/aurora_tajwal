import { Module } from '@nestjs/common'
import { PatternController } from './pattern.controller.js'

/**
 * P2-T05 — GET/POST/PUT /patterns · GET/PUT /patterns/{id}/days · GET /patterns/duplicates · POST /patterns/{id}/mark-duplicate-of/{other}
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [PatternController] })
export class RosteringPatternModule {}
