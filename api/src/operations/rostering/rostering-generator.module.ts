import { Module } from '@nestjs/common'

/**
 * P2-T04 — GET/POST/PUT /shift-types · POST /shift-types/{id}/retire · GET/POST/PUT /cycles · POST /cycles/{id}/generate · POST /patterns/{id}/slices
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [] })
export class RosteringGeneratorModule {}
