import { Module } from '@nestjs/common'
import { AssignmentController } from './assignment.controller.js'

/**
 * P2-T06 — PUT /assignments · GET /assignments · POST /assignments/{id}/close
 *
 * `app.module.ts` registered this module EMPTY before the wave started, for the reason
 * `LookupsModule` and `IdentityModule` were in phase 1: it is the one file every lane
 * would otherwise edit, and several lanes editing one file in one working tree is how a
 * wave loses work. This lane owns only this module's own `controllers` array and the
 * files it imports.
 */
@Module({ controllers: [AssignmentController] })
export class RosteringAssignmentModule {}
