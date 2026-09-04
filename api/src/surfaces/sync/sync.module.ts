import { Module } from '@nestjs/common'

/**
 * P3-T13 — GET /sync/reference-data · POST /sync/outbox · GET /sync/status
 * GET /daily-sheets · GET /daily-sheets/{id}/print · POST /daily-sheets/{id}/sign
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
 *
 * THE DAILY SHEETS ARE HERE (PD-145). `GET /daily-sheets`, `/{id}/sign` and `/{id}/print`
 * appeared in `spec.md` §4 and in no task's file list, so nobody owed them. They land with
 * this lane because `0305` is ONE migration: the signed `daily_sheet` is both the offline
 * capture's artefact and T-2/T-9's screen, and splitting one table across two lanes is how
 * two halves of a signature end up disagreeing about what a signature is.
 */
@Module({ controllers: [] })
export class SyncModule {}
