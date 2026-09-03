import { Module } from '@nestjs/common'

/**
 * P2-T08 — POST /client-roster-declarations/import · GET /client-roster-declarations · PUT /client-roster-declarations/{id}/mapping · GET /roster-variance
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: `app.module.ts` is the one
 * file every lane would otherwise edit, and several lanes editing one file in one
 * working tree is how a wave loses work. The lane owns only this module's own
 * `controllers` array and the files it imports.
 */
@Module({ controllers: [] })
export class RosteringDeclarationModule {}
