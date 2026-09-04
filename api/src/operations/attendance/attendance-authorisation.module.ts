import { Module } from '@nestjs/common'

/**
 * P3-T10 — POST /overtime-authorizations · GET /overtime-authorizations
 * POST /overtime-authorizations/{id}/revoke · GET /overtime-authorizations/policy-report (PD-145)
 * GET /overtime/unauthorised
 *
 * Registered EMPTY by the orchestrator before the wave starts, for the reason
 * `RosteringAssignmentModule` was in phase 2 and `LookupsModule` in phase 1:
 * `app.module.ts` is the one file every lane would otherwise edit, and several lanes
 * editing one file in one working tree is how a wave loses work. The lane owns only this
 * module's own `controllers` array and the files it imports.
 *
 * An empty module registers NO controller and therefore no route, so every phase-3 path
 * still answers 404 in the real error envelope — which is the correct red for the fifty-one
 * spec files that assert against HTTP, and the property that makes registering these six
 * modules now safe. A controller that threw would turn each of those 404s into a 500.
 */
@Module({ controllers: [] })
export class AttendanceAuthorisationModule {}
